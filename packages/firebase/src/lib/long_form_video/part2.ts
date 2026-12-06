// Part 2 of 2 of long_form_video.ts, split by scripts/codemods/split-module.mjs.
// Import it through long_form_video, not directly.
import * as admin from 'firebase-admin';
import { TranscoderServiceClient } from '@google-cloud/video-transcoder';
import type { Inngest } from 'inngest';
import { verifyMasterAudioObject } from '../../functions/storage/verifyMasterAudio';
import { buildMasterAudioStitchPlan, derivePrivateRenderOutputUris, type PrivateRenderOutputIdentity, type VerifiedMasterAudioForStitch } from '../../functions/video/stitchMasterAudio';
import { inspectPrivateRenderJob, transitionPrivateRenderJob, type PrivateRenderJobIdentity } from '../../functions/video/renderJobLifecycle';
import { finalizeOperationReservation } from '../../functions/billing/enforceOperationCost';
import { renderFailureReservationOutcome } from '../../functions/video/renderCostLifecycle';
import { renderResolution, STITCH_MAX_POLL_ATTEMPTS, STITCH_POLL_INTERVAL_SECONDS, toGcsUri } from './part1';

/**
 * Stitches multiple video segments into one using Google Cloud Transcoder API
 *
 * FIX #5: Now supports audio when source videos have audio tracks
 */
export const stitchVideoFn = (inngestClient: Inngest) => inngestClient.createFunction(
    {
        id: "stitch-video-segments",
        retries: 3,
        onFailure: async ({ event, error: _err, step }) => {
            const eventData = ((event.data?.event?.data as Record<string, unknown>) || {}) as Record<string, unknown>;
            const jobId = typeof eventData.jobId === 'string' ? eventData.jobId : '';
            const userId = typeof eventData.userId === 'string' ? eventData.userId : '';
            const costReservationId = typeof eventData.costReservationId === 'string'
                ? eventData.costReservationId
                : undefined;
            const rawPrivateOutputIdentity = eventData.privateOutputIdentity;
            let privateLifecycleIdentity: PrivateRenderJobIdentity | undefined;

            if (jobId && userId && rawPrivateOutputIdentity !== undefined) {
                const privateOutputIdentity = rawPrivateOutputIdentity as PrivateRenderOutputIdentity;
                privateLifecycleIdentity = {
                    jobId,
                    ownerUid: userId,
                    projectId: privateOutputIdentity.projectId,
                };
            }

            if (jobId) {
                try {
                    await step.run("mark-failed", async () => {
                        if (privateLifecycleIdentity) {
                            await transitionPrivateRenderJob(admin.firestore(), {
                                identity: privateLifecycleIdentity,
                                allowedStatuses: ['queued', 'processing', 'stitching'],
                                nextStatus: 'failed',
                                update: {
                                    stitchError: 'The cloud renderer could not complete this job.',
                                    error: 'The private project render could not complete.',
                                    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                                },
                            });
                            return;
                        }
                        await admin.firestore().collection("videoJobs").doc(jobId).set({
                            status: "failed",
                            stitchError: 'The cloud renderer could not complete this job.',
                            updatedAt: admin.firestore.FieldValue.serverTimestamp()
                        }, { merge: true });
                    });
                } catch {
                    console.error('Unable to record render failure status', { jobId });
                }
            }

            if (costReservationId && userId) {
                const transcoderSubmissionAttempted = jobId
                    ? await step.run('inspect-transcoder-submission-for-cost', async () => {
                        try {
                            const job = await admin.firestore().collection('videoJobs').doc(jobId).get();
                            const submission = job.data()?.transcoderSubmission as Record<string, unknown> | undefined;
                            return submission?.attemptedAt !== undefined;
                        } catch {
                            return true;
                        }
                    })
                    : false;
                const outcome = renderFailureReservationOutcome({ transcoderSubmissionAttempted });
                await step.run('reconcile-failed-render-cost', async () => {
                    await finalizeOperationReservation({ userId, operationId: costReservationId, outcome });
                });
            }
        },
    },
    { event: "video/stitch.requested" },
    async ({ event, step }) => {
        const eventData = event.data as Record<string, unknown>;
        const jobId = typeof eventData.jobId === 'string' ? eventData.jobId : '';
        const userId = typeof eventData.userId === 'string' ? eventData.userId : '';
        const segmentUrls = Array.isArray(eventData.segmentUrls)
            ? eventData.segmentUrls.filter((url): url is string => typeof url === 'string' && url.trim().length > 0)
            : [];
        const segmentDurationsSeconds = Array.isArray(eventData.segmentDurationsSeconds)
            ? eventData.segmentDurationsSeconds.map(Number)
            : undefined;
        const includeAudio = eventData.includeAudio === true;
        const costReservationId = typeof eventData.costReservationId === 'string'
            ? eventData.costReservationId
            : undefined;
        const rawPrivateOutputIdentity = eventData.privateOutputIdentity;
        let privateLifecycleIdentity: PrivateRenderJobIdentity | undefined;
        const transcoder = new TranscoderServiceClient();
        try {
            const projectId = admin.app().options.projectId;
            const location = process.env.VERTEX_VIDEO_LOCATION || 'us-central1';
            const bucket = admin.storage().bucket();
            const outputDir = `gs://${bucket.name}/generated/${userId}/long-form/${jobId}/output/`;

            if (!jobId || !userId || segmentUrls.length === 0) {
                throw new Error('Stitch request is missing its job, owner, or video segment contract.');
            }

            let privateOutputIdentity: PrivateRenderOutputIdentity | undefined;
            if (rawPrivateOutputIdentity !== undefined) {
                privateOutputIdentity = rawPrivateOutputIdentity as PrivateRenderOutputIdentity;
                derivePrivateRenderOutputUris({
                    bucketName: bucket.name,
                    expectedOwnerUid: userId,
                    expectedJobId: jobId,
                    identity: privateOutputIdentity,
                });
                privateLifecycleIdentity = {
                    jobId,
                    ownerUid: userId,
                    projectId: privateOutputIdentity.projectId,
                };
                await step.run('verify-private-render-authority', async () => {
                    const state = await inspectPrivateRenderJob(admin.firestore(), privateLifecycleIdentity!);
                    if (state.terminal) {
                        throw new Error(`Private render job is already terminal (${state.status}).`);
                    }
                });
            }

            const requirePrivateTransition = async (
                allowedStatuses: readonly string[],
                nextStatus: string,
                update: Record<string, unknown>,
            ): Promise<void> => {
                if (!privateLifecycleIdentity) return;
                const transition = await transitionPrivateRenderJob(admin.firestore(), {
                    identity: privateLifecycleIdentity,
                    allowedStatuses,
                    nextStatus,
                    update,
                });
                if (!transition.applied) {
                    throw new Error(`Private render job cannot advance from terminal/status ${transition.status}.`);
                }
            };
            const assertPrivateRenderActive = async (): Promise<void> => {
                if (!privateLifecycleIdentity) return;
                const state = await inspectPrivateRenderJob(admin.firestore(), privateLifecycleIdentity);
                if (state.terminal) {
                    throw new Error(`Private render job cannot continue from terminal status ${state.status}.`);
                }
            };

            const rawMaster = eventData.masterAudio;
            const masterRecord = rawMaster && typeof rawMaster === 'object' && !Array.isArray(rawMaster)
                ? rawMaster as Record<string, unknown>
                : undefined;
            let masterAudio: VerifiedMasterAudioForStitch | undefined;
            if (privateOutputIdentity && !masterRecord) {
                throw new Error('Private project renders require a verified canonical master.');
            }
            if (masterRecord) {
                const verification = await step.run('reverify-canonical-master', async () => {
                    return verifyMasterAudioObject(userId, {
                        storagePath: masterRecord.storagePath as string,
                        expectedSha256: masterRecord.contentHash as string,
                        masterFingerprint: masterRecord.masterFingerprint as string,
                    });
                });
                if (verification.generation !== masterRecord.generation) {
                    throw new Error('Canonical master generation changed before the stitch worker started.');
                }
                masterAudio = {
                    storagePath: verification.storagePath,
                    contentHash: verification.contentHash,
                    generation: verification.generation,
                    masterFingerprint: masterRecord.masterFingerprint as string,
                    volume: masterRecord.volume as number,
                    uri: `gs://${bucket.name}/${verification.storagePath}`,
                };
            }

            const waitForTranscoderJob = async (jobName: string, stepPrefix: string): Promise<void> => {
                let jobStatus = 'PENDING';
                let retries = 0;
                while (jobStatus !== 'SUCCEEDED' && jobStatus !== 'FAILED' && retries < STITCH_MAX_POLL_ATTEMPTS) {
                    await assertPrivateRenderActive();
                    await step.sleep(`${stepPrefix}-wait-${retries}`, `${STITCH_POLL_INTERVAL_SECONDS}s`);
                    await assertPrivateRenderActive();
                    jobStatus = await step.run(`${stepPrefix}-status-${retries}`, async () => {
                        const result = await transcoder.getJob({ name: jobName });
                        const job = result[0];
                        if (job.state === 'FAILED') {
                            throw new Error(`Transcoder job failed: ${job.error?.message}`);
                        }
                        return job.state as string;
                    });
                    retries++;
                }
                if (jobStatus !== 'SUCCEEDED') {
                    throw new Error(`Transcoder job timed out after ${STITCH_MAX_POLL_ATTEMPTS * STITCH_POLL_INTERVAL_SECONDS}s.`);
                }
            };

            // Skip-if-intent-exists for the PUBLIC videoJobs path: the private
            // render path is already guarded by its transition state machine.
            // expectedStage === null matches any recorded stage (standard
            // stitch path records the job name without a distinct stage).
            const readPublicTranscoderJob = async (expectedStage: string | null): Promise<string | null> => {
                if (privateLifecycleIdentity) return null;
                const snapshot = await admin.firestore().collection('videoJobs').doc(jobId).get();
                const data = snapshot.data();
                if (typeof data?.transcoderJobName !== 'string') return null;
                if (expectedStage !== null && data.renderStage !== expectedStage) return null;
                console.log(`[LongForm] Reusing previously submitted transcoder job for stage ${expectedStage ?? 'standard-stitch'}: ${data.transcoderJobName}`);
                return data.transcoderJobName as string;
            };

            // Transcoder has no caller-provided idempotency key. Record an
            // intent immediately before every external submission so a worker
            // retry cannot incorrectly refund a provider job that may have
            // been accepted between the request and our next Firestore write.
            const markTranscoderSubmissionAttempted = async (stage: string): Promise<void> => {
                await step.run(`mark-${stage}-transcoder-submission-attempted`, async () => {
                    if (privateLifecycleIdentity) {
                        await requirePrivateTransition(['queued', 'processing', 'stitching'], 'stitching', {
                            renderStage: stage,
                            transcoderSubmission: {
                                attemptedAt: admin.firestore.FieldValue.serverTimestamp(),
                                stage,
                            },
                            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                        });
                        return;
                    }
                    await admin.firestore().collection('videoJobs').doc(jobId).set({
                        status: 'stitching',
                        renderStage: stage,
                        transcoderSubmission: {
                            attemptedAt: admin.firestore.FieldValue.serverTimestamp(),
                            stage,
                        },
                        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                    }, { merge: true });
                });
            };

            if (masterAudio) {
                const options = eventData.options && typeof eventData.options === 'object'
                    ? eventData.options as Record<string, unknown>
                    : {};
                const plan = buildMasterAudioStitchPlan({
                    bucketName: bucket.name,
                    jobId,
                    userId,
                    resolution: renderResolution(options.resolution),
                    timelineDurationSeconds: Number(options.timelineDurationSeconds),
                    segmentUris: segmentUrls,
                    ...(segmentDurationsSeconds ? { segmentDurationsSeconds } : {}),
                    masterAudio,
                    ...(privateOutputIdentity ? { privateOutputIdentity } : {}),
                });

                await markTranscoderSubmissionAttempted('submitting_video_concatenation');
                const concatJobName = await step.run('concatenate-video-without-native-audio', async () => {
                    await assertPrivateRenderActive();
                    // Skip-if-intent-exists: a step retry must not re-submit a
                    // billable Transcoder job that a previous attempt already
                    // created and recorded (transcoderJobName + renderStage).
                    const existing = await readPublicTranscoderJob('concatenating_video');
                    if (existing) return existing;
                    const [job] = await transcoder.createJob({
                        parent: transcoder.locationPath(projectId!, location),
                        job: { outputUri: plan.intermediateOutputUri, config: plan.concatenateConfig },
                    });
                    return job.name as string;
                });
                await step.run('mark-master-render-concatenating', async () => {
                    if (privateLifecycleIdentity) {
                        await requirePrivateTransition(['stitching'], 'stitching', {
                            transcoderJobName: concatJobName,
                            renderStage: 'concatenating_video',
                            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                        });
                        return;
                    }
                    await admin.firestore().collection('videoJobs').doc(jobId).set({
                        status: 'stitching',
                        transcoderJobName: concatJobName,
                        renderStage: 'concatenating_video',
                        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                    }, { merge: true });
                });
                await waitForTranscoderJob(concatJobName, 'concat-video');

                await markTranscoderSubmissionAttempted('submitting_canonical_master_mix');
                const masterJobName = await step.run('map-canonical-master-audio', async () => {
                    await assertPrivateRenderActive();
                    const existing = await readPublicTranscoderJob('mapping_canonical_master');
                    if (existing) return existing;
                    const [job] = await transcoder.createJob({
                        parent: transcoder.locationPath(projectId!, location),
                        job: { outputUri: plan.finalOutputUri, config: plan.masterMixConfig },
                    });
                    return job.name as string;
                });
                await step.run('mark-master-render-mixing', async () => {
                    if (privateLifecycleIdentity) {
                        await requirePrivateTransition(['stitching'], 'stitching', {
                            transcoderJobName: masterJobName,
                            renderStage: 'mapping_canonical_master',
                            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                        });
                        return;
                    }
                    await admin.firestore().collection('videoJobs').doc(jobId).set({
                        status: 'stitching',
                        transcoderJobName: masterJobName,
                        renderStage: 'mapping_canonical_master',
                        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                    }, { merge: true });
                });
                await waitForTranscoderJob(masterJobName, 'map-master-audio');

                const completedVideoUri = privateOutputIdentity
                    ? plan.finalVideoUri
                    : `gs://${bucket.name}/generated/${userId}/long-form/${jobId}/output/master-pass/final_output.mp4`;
                const resultGeneration = privateOutputIdentity
                    ? await step.run('inspect-private-render-generation', async () => {
                        await assertPrivateRenderActive();
                        const bucketPrefix = `gs://${bucket.name}/`;
                        if (!plan.finalVideoUri.startsWith(bucketPrefix)) {
                            throw new Error('Private render output left the configured project bucket.');
                        }
                        const objectPath = plan.finalVideoUri.slice(bucketPrefix.length);
                        const [metadata] = await bucket.file(objectPath).getMetadata();
                        const generation = String(metadata.generation ?? '');
                        if (!/^[1-9][0-9]{0,29}$/.test(generation) || metadata.contentType !== 'video/mp4') {
                            throw new Error('Private render output generation or MIME type is invalid.');
                        }
                        return generation;
                    })
                    : undefined;
                await step.run('mark-master-render-completed', async () => {
                    if (privateLifecycleIdentity) {
                        await requirePrivateTransition(['stitching'], 'completed', {
                            videoUrl: completedVideoUri,
                            resultUri: completedVideoUri,
                            resultGeneration,
                            progress: 100,
                            completedAt: admin.firestore.FieldValue.serverTimestamp(),
                            output: {
                                url: completedVideoUri,
                                metadata: {
                                    duration_seconds: segmentUrls.length * 5,
                                    fps: 30,
                                    mime_type: 'video/mp4',
                                    audioMix: 'master_replaces_native',
                                    masterContentHash: masterAudio.contentHash,
                                    masterGeneration: masterAudio.generation,
                                },
                            },
                            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                        });
                        return;
                    }
                    await admin.firestore().collection('videoJobs').doc(jobId).set({
                        status: 'completed',
                        videoUrl: completedVideoUri,
                        ...(privateOutputIdentity ? {
                            resultUri: completedVideoUri,
                            resultGeneration,
                            progress: 100,
                            completedAt: admin.firestore.FieldValue.serverTimestamp(),
                        } : {}),
                        output: {
                            url: completedVideoUri,
                            metadata: {
                                duration_seconds: segmentUrls.length * 5,
                                fps: 30,
                                mime_type: 'video/mp4',
                                audioMix: 'master_replaces_native',
                                masterContentHash: masterAudio.contentHash,
                                masterGeneration: masterAudio.generation,
                            },
                        },
                        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                    }, { merge: true });
                });
                if (costReservationId) {
                    await step.run('settle-master-render-cost', async () => {
                        await finalizeOperationReservation({ userId, operationId: costReservationId, outcome: 'SETTLED' });
                    });
                }
                return;
            }

            await markTranscoderSubmissionAttempted('submitting_standard_stitch');
            const jobName = await step.run("create-transcoder-job", async () => {
                // Skip-if-intent-exists: the standard stitch path records the
                // transcoder job name in the same document right after
                // submission; a retry must reuse it, never re-submit.
                const existing = await readPublicTranscoderJob(null);
                if (existing) return existing;

                const requestedDuration = typeof eventData.totalDuration === 'number'
                    ? eventData.totalDuration
                    : (eventData.options && typeof eventData.options === 'object' && (eventData.options as Record<string, unknown>).timelineDurationSeconds
                        ? Number((eventData.options as Record<string, unknown>).timelineDurationSeconds)
                        : undefined);

                let endTimeOffset: { seconds: number; nanos: number } | undefined;
                if (requestedDuration && Number.isFinite(requestedDuration) && requestedDuration > 0) {
                    endTimeOffset = {
                        seconds: Math.floor(requestedDuration),
                        nanos: Math.round((requestedDuration - Math.floor(requestedDuration)) * 1e9)
                    };
                }

                // FIX #5: Build elementary streams dynamically based on audio availability
                const elementaryStreams: Record<string, unknown>[] = [
                    {
                        key: "video_stream0",
                        videoStream: {
                            h264: {
                                heightPixels: 720,
                                widthPixels: 1280,
                                bitrateBps: 5000000,
                                frameRate: 30,
                            },
                        },
                    }
                ];

                // Add audio stream if source videos have audio
                if (includeAudio) {
                    elementaryStreams.push({
                        key: "audio_stream0",
                        audioStream: {
                            codec: "aac",
                            bitrateBps: 128000,
                            channelCount: 2,
                            sampleRateHertz: 48000,
                        },
                    });
                }

                const muxStreamElementary = includeAudio
                    ? ["video_stream0", "audio_stream0"]
                    : ["video_stream0"];

                const jobResult = await transcoder.createJob({
                    parent: transcoder.locationPath(projectId!, location),
                    job: {
                        outputUri: outputDir,
                        config: {
                            inputs: segmentUrls.map((url: string, index: number) => {
                                return { key: `input${index}`, uri: toGcsUri(url) };
                            }),
                            editList: [
                                {
                                    key: "atom0",
                                    inputs: segmentUrls.map((_url: string, index: number) => `input${index}`),
                                    ...(endTimeOffset ? { endTimeOffset } : {})
                                }
                            ],
                            elementaryStreams,
                            muxStreams: [
                                {
                                    key: "final_output",
                                    container: "mp4",
                                    elementaryStreams: muxStreamElementary,
                                }
                            ]
                        }
                    }
                });
                const jobList = jobResult as unknown as Record<string, unknown>[];
                const job = jobList[0];
                return job.name as string;
            });

            // Update status to stitching
            await step.run("update-status-stitching", async () => {
                await admin.firestore().collection("videoJobs").doc(jobId).set({
                    status: "stitching",
                    transcoderJobName: jobName,
                    updatedAt: admin.firestore.FieldValue.serverTimestamp()
                }, { merge: true });
            });

            await waitForTranscoderJob(jobName, 'stitch-video');

            // Keep the output owner-controlled. The renderer resolves this
            // canonical identity through authenticated Storage when needed.
            const finalVideoUrl = await step.run("get-final-url", async () => {
                return `gs://${bucket.name}/generated/${userId}/long-form/${jobId}/output/final_output.mp4`;
            });

            // Update status to completed
            await step.run("mark-completed", async () => {
                const eventData = event.data as Record<string, unknown>;
                await admin.firestore().collection("videoJobs").doc(jobId).set({
                    status: "completed",
                    videoUrl: finalVideoUrl, segmentUrls,
                    output: {
                        url: finalVideoUrl,
                        metadata: (eventData.metadata as Record<string, unknown>) || {
                            // Fallback if metadata missing in event
                            duration_seconds: segmentUrls.length * 5,
                            fps: 30,
                            mime_type: "video/mp4",
                            resolution: "1280x720"
                        }
                    },
                    updatedAt: admin.firestore.FieldValue.serverTimestamp()
                }, { merge: true });
            });
            if (costReservationId) {
                await step.run('settle-render-cost', async () => {
                    await finalizeOperationReservation({ userId, operationId: costReservationId, outcome: 'SETTLED' });
                });
            }

        } catch (error: unknown) {
            console.error('Stitching failed, propagating for Inngest retry / onFailure', {
                jobId,
                message: error instanceof Error ? error.message : 'unknown',
            });
            throw error;
        } finally {
            await transcoder.close();
        }
    }
);
