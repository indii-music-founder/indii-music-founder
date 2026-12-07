// Part 1 of 2 of long_form_video.ts, split by scripts/codemods/split-module.mjs.
// Import it through long_form_video, not directly.
import * as admin from 'firebase-admin';
import { GoogleAuth } from 'google-auth-library';
import { z } from 'zod';
import { TranscoderServiceClient } from '@google-cloud/video-transcoder';
import type { Inngest } from 'inngest';
import { getVertexAIBaseUrl } from '../vertexClient';
import { finalizeOperationReservation } from '../../functions/billing/enforceOperationCost';
import { providerFailureReservationOutcome } from '../../functions/video/renderCostLifecycle';
import { resolveVeoModel } from '../video';
import { loadOwnedVideoSeedImage } from '../video_generation_direct';

/**
 * Robustly converts a Google Storage URL to a gs:// URI.
 */
export function toGcsUri(url: string): string {
    const uri = url;
    try {
        if (uri.startsWith('gs://')) {
            return uri;
        }
        if (uri.startsWith('http')) {
            const u = new URL(uri);
            if (u.hostname === 'storage.googleapis.com' || u.hostname === 'storage.cloud.google.com') {
                // Remove leading slash from pathname and decode to handle spaces/special chars
                const path = decodeURIComponent(u.pathname.substring(1));
                return `gs://${path}`;
            }
        }
    } catch (e) {
        console.warn(`[toGcsUri] Failed to parse URL ${url}:`, e);
    }
    // Fallback for simple cases or failures
    if (uri.startsWith('https://storage.googleapis.com/')) {
        return uri.replace('https://storage.googleapis.com/', 'gs://');
    }
    return uri;
}

// ----------------------------------------------------------------------------
// Types & Schemas
// ----------------------------------------------------------------------------

export const LongFormVideoJobSchema = z.object({
    // Browser-provided job and owner IDs are legacy correlation fields only.
    // Admission replaces both with server-owned values before queueing work.
    jobId: z.string().min(1).max(128).optional(),
    userId: z.string().min(1).max(128).optional(),
    orgId: z.string().optional().default("personal"),
    prompts: z.array(z.string().trim().min(1).max(500)).min(1).max(96),
    totalDuration: z.preprocess(
        (val) => (val === '' || val === null || val === undefined ? undefined : val),
        z.coerce.number().optional(),
    ),
    bpm: z.number().finite().positive().min(40).max(260).optional(),
    startImage: z.string().optional(),
    /** Server-created reservation; browser input is overwritten at admission. */
    costReservationId: z.string().min(1).max(256).optional(),
    options: z.object({
        aspectRatio: z.enum(["16:9", "9:16", "1:1"]).optional().default("16:9"),
        resolution: z.enum(["720p", "1080p", "4k"]).optional(),
        seed: z.number().optional(),
        negativePrompt: z.string().optional(),
        personGeneration: z.enum(['dont_allow', 'allow_adult', 'allow_all']).optional(),
        generateAudio: z.boolean().optional(),
        thinking: z.boolean().optional(),
        model: z.enum(["lite", "fast", "pro"]).optional(),
        bpm: z.number().finite().positive().min(40).max(260).optional(),
    }).optional().default({})
});

export type LongFormVideoJobInput = z.infer<typeof LongFormVideoJobSchema>;

const MAX_START_IMAGE_BYTES = 8 * 1024 * 1024;
const SUPPORTED_START_IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

/**
 * Validates and extracts Base64 string from a startImage input.
 * Supports Data URLs and raw Base64 strings.
 * Rejects remote URLs (http/https).
 */
export function validateStartImage(input: string): string {
    const trimmed = input.trim();
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('gs://')) {
        throw new Error("Invalid startImage: Remote URLs are not supported here. Use bounded Base64 or a server-resolved owner asset.");
    }

    let base64 = trimmed;
    if (trimmed.startsWith('data:')) {
        const commaIndex = trimmed.indexOf(',');
        if (commaIndex === -1) {
            throw new Error("Invalid startImage: Malformed Data URL (missing comma).");
        }
        const metadata = trimmed.slice(5, commaIndex).toLowerCase();
        const mimeType = metadata.split(';')[0];
        if (!metadata.endsWith(';base64') || !SUPPORTED_START_IMAGE_MIME_TYPES.has(mimeType)) {
            throw new Error('Invalid startImage: only JPEG, PNG, and WebP Base64 data URLs are supported.');
        }
        base64 = trimmed.slice(commaIndex + 1);
    } else if (trimmed.includes(',')) {
        // Reject comma in raw base64
        throw new Error("Invalid startImage: Raw Base64 string cannot contain commas.");
    }

    // Validate Base64 characters (allowing whitespace which we strip)
    const cleanBase64 = base64.replace(/\s/g, '');
    const base64Regex = /^[A-Za-z0-9+/]*={0,2}$/;

    // Ensure it is not empty
    if (cleanBase64.length === 0) {
        throw new Error("Invalid startImage: Empty Base64 string.");
    }

    if (!base64Regex.test(cleanBase64)) {
        throw new Error("Invalid startImage: String contains invalid Base64 characters.");
    }

    const byteLength = Buffer.byteLength(cleanBase64, 'base64');
    if (byteLength <= 0 || byteLength > MAX_START_IMAGE_BYTES) {
        throw new Error(`Invalid startImage: image must be between 1 byte and ${MAX_START_IMAGE_BYTES} bytes.`);
    }

    return cleanBase64;
}

/** Resolve only canonical owner-scoped references before Vertex sees image bytes. */
async function resolveLongFormStartImage(userId: string, startImage?: string): Promise<string | undefined> {
    if (!startImage) return undefined;
    if (startImage.startsWith('gs://')) {
        const image = await loadOwnedVideoSeedImage(userId, startImage);
        return image.imageBytes;
    }
    return validateStartImage(startImage);
}

// ----------------------------------------------------------------------------
// Constants
// ----------------------------------------------------------------------------

// Polling configuration
const SEGMENT_POLL_INTERVAL_SECONDS = 10;
const SEGMENT_MAX_POLL_ATTEMPTS = 30;
export const STITCH_POLL_INTERVAL_SECONDS = 10;
export const STITCH_MAX_POLL_ATTEMPTS = 60;

// Video segment defaults
const DEFAULT_SEGMENT_DURATION_SECONDS = 5;
const LEGAL_VEO_SEGMENT_DURATIONS = [4, 6, 8] as const;

/**
 * Resolves a legal Veo segment duration ({4, 6, 8}s) quantized to musical
 * bar phrases (4, 2, or 1 bar in 4/4 time) when `bpm` is supplied, falling back
 * to the legacy `totalDuration / promptCount` or 5s default when `bpm` is absent.
 */
export function resolveLongFormSegmentDuration(input: {
    bpm?: number;
    totalDuration?: number;
    promptCount: number;
    hasFrameInput?: boolean;
}): number {
    if (typeof input.bpm === 'number' && Number.isFinite(input.bpm) && input.bpm >= 40 && input.bpm <= 260) {
        if (input.hasFrameInput) {
            return 8;
        }
        const barSeconds = 4 * (60 / input.bpm);
        let phraseSeconds = barSeconds;
        for (const bars of [4, 2, 1] as const) {
            const candidate = bars * barSeconds;
            if (candidate <= 8.5) {
                phraseSeconds = candidate;
                break;
            }
        }
        let bestDuration: 4 | 6 | 8 = 8;
        let smallestDelta = Number.POSITIVE_INFINITY;
        for (const legal of LEGAL_VEO_SEGMENT_DURATIONS) {
            const delta = Math.abs(legal - phraseSeconds);
            if (delta < smallestDelta || (delta === smallestDelta && legal > bestDuration)) {
                smallestDelta = delta;
                bestDuration = legal;
            }
        }
        return bestDuration;
    }

    if (input.totalDuration && input.promptCount > 0) {
        const calculated = Math.ceil(input.totalDuration / input.promptCount);
        if (calculated <= 4) return 4;
        if (calculated <= 6) return 6;
        return 8;
    }
    return DEFAULT_SEGMENT_DURATION_SECONDS;
}

// Frame extraction defaults
const _DEFAULT_FRAME_EXTRACTION_OFFSET_SECONDS = 4.5;
const FRAME_EXTRACTION_POLL_INTERVAL_MS = 2000;
const FRAME_EXTRACTION_MAX_POLL_ATTEMPTS = 20;

export function renderResolution(raw: unknown): { width: number; height: number } {
    if (typeof raw !== 'string') return { width: 1280, height: 720 };
    const match = raw.match(/^(\d{2,4})x(\d{2,4})$/);
    if (!match) return { width: 1280, height: 720 };
    const width = Number(match[1]);
    const height = Number(match[2]);
    if (width < 64 || height < 64 || width > 3840 || height > 3840) {
        throw new Error('Requested render resolution is outside the allowed range.');
    }
    return { width, height };
}

// ----------------------------------------------------------------------------
// Inngest Functions
// ----------------------------------------------------------------------------

/**
 * Generates multiple video segments (Daisychaining)
 *
 * Uses Veo to generate each segment. If a startImage is provided (or extracted
 * from previous segment), it uses it for continuity.
 */
export const generateLongFormVideoFn = (inngestClient: Inngest, _legacyUnusedProviderCredential?: string) => inngestClient.createFunction(
    { id: "generate-long-form-video" },
    { event: "video/long_form.requested" },
    async ({ event, step }) => {
        const data = event.data as LongFormVideoJobInput;
        const { jobId, prompts, userId, startImage, options, orgId, costReservationId } = data;
        if (!jobId || !userId) {
            throw new Error('Long-form generation event is missing the server-owned job or owner identity.');
        }
        const segmentUrls: string[] = [];

        // Resolve the canonical reference inside the reconciliation boundary:
        // an invalid/deleted owner asset occurs before Vertex submission and
        // must void its reservation instead of leaving a hold to expire.
        let currentStartImage: string | undefined;
        const isThinking = options?.thinking === true;
        let providerSubmissionAttempted = false;

        console.log(`[Inngest] Starting long-form generation for Job: ${jobId} (Thinking: ${isThinking})`);

        try {
            currentStartImage = await resolveLongFormStartImage(userId, startImage);
            // Update main job status
            await step.run("update-parent-processing", async () => {
                await admin.firestore().collection("videoJobs").doc(jobId).set({
                    status: "processing",
                    updatedAt: admin.firestore.FieldValue.serverTimestamp()
                }, { merge: true });
            });

            for (let i = 0; i < prompts.length; i++) {
                const segmentId = `${jobId}_seg_${i}`;
                const rawPrompt = prompts[i];
                let segmentPrompt = isThinking
                    ? `[Think CINEMATIC PHYSICS & CONTINUITY]: ${rawPrompt}`
                    : rawPrompt;

                if (segmentPrompt.length > 500) {
                    segmentPrompt = segmentPrompt.substring(0, 500);
                }

                // 1. Trigger Video Generation (Vertex AI)
                const operationName = await step.run(`trigger-segment-${i}`, async () => {
                    // Skip-if-intent-exists: an Inngest retry re-runs this
                    // step from scratch. If a previous attempt already
                    // submitted (and recorded) the Veo operation, re-submitting
                    // would create a SECOND billable generation for the same
                    // segment. Reuse the recorded operation instead.
                    const jobSnap = await admin.firestore().collection('videoJobs').doc(jobId).get();
                    const existingSubmission = jobSnap.data()?.vertexSubmission as
                        | { segmentIndex?: number; operationName?: string; attemptedAt?: unknown }
                        | undefined;
                    if (
                        existingSubmission?.operationName
                        && typeof existingSubmission.segmentIndex === 'number'
                        && existingSubmission.segmentIndex >= i
                    ) {
                        console.log(`[LongForm] Reusing previously submitted Veo operation for segment ${i}: ${existingSubmission.operationName}`);
                        providerSubmissionAttempted = true;
                        return existingSubmission.operationName;
                    }
                    if (
                        existingSubmission?.attemptedAt !== undefined
                        && typeof existingSubmission.segmentIndex === 'number'
                        && existingSubmission.segmentIndex >= i
                    ) {
                        // An earlier attempt reached the provider but its
                        // operation name was never recorded (response lost).
                        // Fail closed rather than re-submitting billable work.
                        throw new Error(
                            `Segment ${i} has an unconfirmed Veo submission (segmentIndex ${existingSubmission.segmentIndex}); refusing to re-submit. Manual reconciliation required.`,
                        );
                    }

                    const { modelId } = resolveVeoModel(options?.model);

                    const auth = new GoogleAuth({
                        scopes: ['https://www.googleapis.com/auth/cloud-platform']
                    });
                    const client = await auth.getClient();
                    const projectId = await auth.getProjectId();
                    const accessToken = await client.getAccessToken();

                    const location = process.env.VERTEX_VIDEO_LOCATION || 'us-central1';
                    const triggerEndpoint = `${getVertexAIBaseUrl(location)}/v1beta/projects/${projectId}/locations/${location}/publishers/google/models/${modelId}:predictLongRunning`;

                    // Validate startImage format (Base64 vs Data URL)
                    let imagePayload = undefined;
                    if (currentStartImage) {
                        const base64 = validateStartImage(currentStartImage);
                        imagePayload = { image: { bytesBase64Encoded: base64 } };
                    }

                    // Calculate segment duration quantized to BPM bars when available, or legacy totalDuration/default fallback
                    const segmentDuration = resolveLongFormSegmentDuration({
                        bpm: data.bpm ?? options?.bpm,
                        totalDuration: data.totalDuration,
                        promptCount: prompts.length,
                        hasFrameInput: Boolean(imagePayload),
                    });

                    const requestBody = {
                        instances: [
                            {
                                prompt: segmentPrompt,
                                ...(imagePayload ? imagePayload : {})
                            }
                        ],
                        parameters: {
                            sampleCount: 1,
                            durationSeconds: segmentDuration,
                            aspectRatio: options?.aspectRatio || "16:9",
                            resolution: options?.resolution || "720p",
                            ...(options?.personGeneration ? { personGeneration: options.personGeneration } : {}),
                            generateAudio: !!options?.generateAudio
                        }
                    };

                    // Persist intent before the billable provider request. If
                    // an Inngest retry observes an uncertain response, the
                    // reservation must never be released as unused.
                    await admin.firestore().collection('videoJobs').doc(jobId).set({
                        vertexSubmission: {
                            attemptedAt: admin.firestore.FieldValue.serverTimestamp(),
                            segmentIndex: i,
                        },
                        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                    }, { merge: true });
                    providerSubmissionAttempted = true;

                    const triggerResponse = await fetch(triggerEndpoint, {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            'Authorization': `Bearer ${accessToken.token}`
                        },
                        body: JSON.stringify(requestBody)
                    });

                    if (!triggerResponse.ok) {
                        const errorText = await triggerResponse.text();
                        if (triggerResponse.status === 404) {
                            throw new Error(`failed-precondition: Veo model not found or not deployed. Status ${triggerResponse.status}. ${errorText}`);
                        }
                        throw new Error(`Veo Trigger Segment ${i} failed: ${triggerResponse.status} ${errorText}`);
                    }

                    const triggerResult = (await triggerResponse.json()) as Record<string, unknown>;
                    const submittedOperationName = triggerResult.name as string;

                    // Record the operation name so a retry of THIS step (or a
                    // crash before the polling loop) reuses the submitted
                    // operation instead of submitting a second billable one.
                    await admin.firestore().collection('videoJobs').doc(jobId).set({
                        vertexSubmission: {
                            attemptedAt: admin.firestore.FieldValue.serverTimestamp(),
                            segmentIndex: i,
                            operationName: submittedOperationName,
                        },
                        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                    }, { merge: true });

                    return submittedOperationName;
                });

                // Polling Loop
                let segmentResult: Record<string, unknown> | null = null;
                let isDone = false;

                for (let attempt = 0; attempt < SEGMENT_MAX_POLL_ATTEMPTS; attempt++) {
                    await step.sleep(`wait-segment-${i}-${attempt}`, `${SEGMENT_POLL_INTERVAL_SECONDS}s`);

                    segmentResult = await step.run(`poll-segment-${i}-${attempt}`, async () => {
                        const auth = new GoogleAuth({
                            scopes: ['https://www.googleapis.com/auth/cloud-platform']
                        });
                        const client = await auth.getClient();
                        const accessToken = await client.getAccessToken();

                        const location = process.env.VERTEX_VIDEO_LOCATION || 'us-central1';
                        const statusResponse = await fetch(
                            `${getVertexAIBaseUrl(location)}/v1beta/${operationName}`,
                            {
                                headers: {
                                    'Authorization': `Bearer ${accessToken.token}`
                                }
                            }
                        );
                        if (!statusResponse.ok) {
                            if (statusResponse.status >= 400 && statusResponse.status < 500) {
                                const errorText = await statusResponse.text();
                                if (statusResponse.status === 404) {
                                    throw new Error(`failed-precondition: Vertex AI API Error: ${statusResponse.status} ${errorText}`);
                                }
                                throw new Error(`Vertex AI API Error: ${statusResponse.status} ${errorText}`);
                            }
                            return { done: false };
                        }
                        return (await statusResponse.json()) as Record<string, unknown>;
                    });

                    if (segmentResult?.done) {
                        isDone = true;
                        break;
                    }
                }

                if (!isDone || !segmentResult || !segmentResult.response) {
                    throw new Error(`Veo Segment ${i} timed out during polling`);
                }

                // Store segment in Cloud Storage
                const segmentUrl = await step.run(`store-segment-${i}`, async () => {
                    const response = segmentResult?.response as Record<string, unknown>;
                    const outputs = response?.outputs as Record<string, unknown>[];
                    const prediction = outputs?.[0];
                    const bucket = admin.storage().bucket();
                    const file = bucket.file(`generated/${userId}/long-form/${jobId}/segments/${segmentId}.mp4`);

                    const video = prediction?.video as Record<string, unknown>;
                    if (video?.bytesBase64Encoded) {
                        await file.save(Buffer.from(video.bytesBase64Encoded as string, 'base64'), {
                            metadata: {
                                contentType: 'video/mp4',
                                metadata: { ownerUid: userId, source: 'vertex_long_form_segment' },
                            },
                        });
                    } else {
                        throw new Error(`Unknown Veo response format for segment ${i}: ` + JSON.stringify(prediction));
                    }

                    return `gs://${bucket.name}/generated/${userId}/long-form/${jobId}/segments/${segmentId}.mp4`;
                });

                segmentUrls.push(segmentUrl);

                await step.run(`update-progress-${i}`, async () => {
                    await admin.firestore().collection("videoJobs").doc(jobId).set({
                        completedSegments: i + 1,
                        progress: Math.floor(((i + 1) / prompts.length) * 100),
                        updatedAt: admin.firestore.FieldValue.serverTimestamp()
                    }, { merge: true });
                });


                // 4. Extract last frame for daisychaining
                if (i < prompts.length - 1) {
                    try {
                        let extractionAttempts = 0;
                        const maxExtractionAttempts = 2;

                        while (extractionAttempts < maxExtractionAttempts) {
                            try {
                                // 4a. Trigger Transcoder Job
                                const jobName = await step.run(`trigger-segment-extract-${i}-attempt-${extractionAttempts}`, async () => {
                                    const auth = new GoogleAuth({
                                        scopes: ['https://www.googleapis.com/auth/cloud-platform']
                                    });
                                    const transcoder = new TranscoderServiceClient();
                                    try {
                                        const projectId = await auth.getProjectId();
                                        const location = process.env.VERTEX_VIDEO_LOCATION || 'us-central1';
                                        const bucket = admin.storage().bucket();
                                        const outputUri = `gs://${bucket.name}/frames/${userId}/${segmentId}/`;

                                        // Normalize Input URI
                                        const inputUri = toGcsUri(segmentUrl);

                                        // Calculate segment duration dynamically
                                        let segmentDuration = DEFAULT_SEGMENT_DURATION_SECONDS;
                                        if (data.totalDuration && prompts.length > 0) {
                                            const calculated = Math.ceil(data.totalDuration / prompts.length);
                                            if (calculated <= 4) segmentDuration = 4;
                                            else if (calculated <= 6) segmentDuration = 6;
                                            else segmentDuration = 8;
                                        }

                                        // Calculate extraction time dynamically (0.5s before end of segment)
                                        const extractionTime = segmentDuration - 0.5;
                                        const extractionSeconds = Math.floor(extractionTime);
                                        const extractionNanos = Math.floor((extractionTime - extractionSeconds) * 1_000_000_000);

                                        // Create Sprite Job
                                        const [job] = await transcoder.createJob({
                                            parent: transcoder.locationPath(projectId, location),
                                            job: {
                                                outputUri,
                                                config: {
                                                    inputs: [{ key: "input0", uri: inputUri }],
                                                    editList: [{ key: "atom0", inputs: ["input0"] }],
                                                    spriteSheets: [
                                                        {
                                                            filePrefix: "frame_",
                                                            startTimeOffset: { seconds: extractionSeconds, nanos: extractionNanos },
                                                            endTimeOffset: { seconds: 0, nanos: 0 },
                                                            columnCount: 1,
                                                            rowCount: 1,
                                                            totalCount: 1,
                                                            quality: 100
                                                        }
                                                    ]
                                                }
                                            }
                                        });
                                        return job.name as string;
                                    } finally {
                                        await transcoder.close();
                                    }
                                });

                                // 4b. Poll Transcoder Job
                                let finalState = 'PROCESSING';

                                for (let j = 0; j < FRAME_EXTRACTION_MAX_POLL_ATTEMPTS; j++) {
                                    await step.sleep(`wait-extract-${i}-${extractionAttempts}-${j}`, `${FRAME_EXTRACTION_POLL_INTERVAL_MS / 1000}s`);

                                    finalState = await step.run(`poll-extract-${i}-${extractionAttempts}-${j}`, async () => {
                                        const transcoder = new TranscoderServiceClient();
                                        try {
                                            const [status] = await transcoder.getJob({ name: jobName });
                                            return status.state as string;
                                        } catch (err: unknown) {
                                            console.warn(`[FrameExtraction] Polling error: ${(err as Error).message}`);
                                            return 'PROCESSING';
                                        } finally {
                                            await transcoder.close();
                                        }
                                    });

                                    if (finalState === 'SUCCEEDED' || finalState === 'FAILED') {
                                        break;
                                    }
                                }

                                if (finalState !== 'SUCCEEDED') {
                                    throw new Error(`Frame extraction failed or timed out: ${finalState}`);
                                }

                                // 4c. Download Frame
                                currentStartImage = await step.run(`download-frame-${i}-attempt-${extractionAttempts}`, async () => {
                                    const bucket = admin.storage().bucket();
                                    const [files] = await bucket.getFiles({ prefix: `frames/${userId}/${segmentId}/frame_` });

                                    if (!files || files.length === 0) {
                                        throw new Error(`No frame file generated for segment ${i}`);
                                    }

                                    const frameFile = files[0];
                                    const [buffer] = await frameFile.download();
                                    return `data:image/jpeg;base64,${buffer.toString('base64')}`;
                                });

                                break; // Success - exit retry loop
                            } catch (e: unknown) {
                                extractionAttempts++;
                                console.warn(`[LongForm] Frame extraction attempt ${extractionAttempts} failed for segment ${i}:`, (e as Error).message);

                                if (extractionAttempts >= maxExtractionAttempts) {
                                    console.error(`[LongForm] All frame extraction attempts failed for segment ${i}. Continuing without visual continuity.`);
                                    await step.run(`log-extraction-failure-${i}`, async () => {
                                        await admin.firestore().collection("videoJobs").doc(jobId).set({
                                            warnings: admin.firestore.FieldValue.arrayUnion(
                                                `Frame extraction failed for segment ${i}: ${(e as Error).message}. Visual continuity may be affected.`
                                            ),
                                            updatedAt: admin.firestore.FieldValue.serverTimestamp()
                                        }, { merge: true });
                                    });
                                    currentStartImage = undefined;
                                }
                            }
                        }
                    } catch (e: unknown) {
                        const errorMsg = (e as Error).message;
                        console.error(`[LongForm] Unexpected error during segment ${i} continuity extraction:`, errorMsg);
                    }
                }
            } // end prompts loop

            // All segments done, trigger stitching
            const derivedMetadata = {
                duration_seconds: data.totalDuration ?? (prompts.length * 5),
                fps: 30,
                mime_type: "video/mp4",
                resolution: options?.aspectRatio === "9:16" ? "720x1280" : "1280x720"
            };

            await step.sendEvent("trigger-stitch", {
                name: "video/stitch.requested",
                data: {
                    jobId,
                    userId,
                    segmentUrls,
                    orgId,
                    metadata: derivedMetadata,
                    includeAudio: !!options?.generateAudio,
                    ...(costReservationId ? { costReservationId } : {}),
                    ...(data.totalDuration ? { totalDuration: data.totalDuration } : {})
                }
            });

        } catch (error: unknown) {
            console.error("[LongFormVideo] Error:", error);
            await step.run("mark-failed", async () => {
                await admin.firestore().collection("videoJobs").doc(jobId).set({
                    status: "failed",
                    error: (error as Error).message,
                    updatedAt: admin.firestore.FieldValue.serverTimestamp()
                }, { merge: true });
            });
            if (costReservationId) {
                const durableSubmissionAttempted = await step.run('inspect-vertex-submission-for-cost', async () => {
                    try {
                        const job = await admin.firestore().collection('videoJobs').doc(jobId).get();
                        const submission = job.data()?.vertexSubmission as Record<string, unknown> | undefined;
                        return providerSubmissionAttempted || submission?.attemptedAt !== undefined;
                    } catch {
                        // Fail closed financially: inability to inspect durable
                        // evidence cannot become a claim that nothing ran.
                        return true;
                    }
                });
                await step.run('reconcile-failed-long-form-cost', async () => {
                    await finalizeOperationReservation({
                        userId,
                        operationId: costReservationId,
                        outcome: providerFailureReservationOutcome({ providerSubmissionAttempted: durableSubmissionAttempted }),
                    });
                });
            }
            throw error;
        }
    }
);
