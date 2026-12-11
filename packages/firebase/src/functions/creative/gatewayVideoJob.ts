/**
 * Creative gateway video job: run a claimed Veo job (poll, download, store, record usage).
 */
import { HttpsError } from 'firebase-functions/v2/https';
import { z } from 'zod';
import { GenerateVideoSchema } from '../../shared/creative';
import { normalizeVideoAspectRatio, normalizeVideoDuration, normalizePersonGeneration, normalizeVideoResolution, normalizeVideoSeed, type VeoPersonGeneration } from '../../shared/creativeNormalizers';
import { type VideoJobDocument } from '../../shared/videoJob';
import { finalizeOperationReservation } from '../billing/enforceOperationCost';
import {
  GATEWAY_VIDEO_WORKER_VERSION,
  type VerifiedVideoInput,
} from './videoJobAuthority';
import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  GoogleGenAI,
  type GenerateVideosOperation,
  type Video,
} from "@google/genai";
import { VIDEO_MAX_POLLS, VIDEO_POLL_INTERVAL_MS, estimateVideoCost, getAiClient, loadTrackedVideoJob, recordUsage, resolveVideoModel, sleep, syncVideoJobUpdate, uploadToStorage } from './gatewayShared';
import { extensionForMime, recordGatewayFailure, resolveVideoJobMode, toImage, toReferenceImages } from './gatewayMediaIO';

async function pollVideoOperation(ai: GoogleGenAI, operation: GenerateVideosOperation, jobId: string): Promise<GenerateVideosOperation> {
  let currentOperation = operation;
  let attempts = 0;

  while (!currentOperation.done && attempts < VIDEO_MAX_POLLS) {
    const trackedJob = await loadTrackedVideoJob(jobId);
    const trackedStatus = typeof trackedJob?.status === 'string' ? trackedJob.status.toLowerCase() : '';
    if (trackedStatus === 'cancelled') {
      throw new HttpsError('cancelled', 'Video generation cancelled by user.');
    }

    attempts += 1;
    await sleep(VIDEO_POLL_INTERVAL_MS);
    currentOperation = await ai.operations.getVideosOperation({ operation: currentOperation });

    await syncVideoJobUpdate(jobId, {
      progress: Math.min(95, Math.round((attempts / VIDEO_MAX_POLLS) * 95)),
      updatedAt: new Date().toISOString(),
    });
  }

  if (!currentOperation.done) {
    throw new Error(`Veo generation timed out after ${attempts} polling attempts.`);
  }

  return currentOperation;
}

function extractGeneratedVideo(operation: GenerateVideosOperation): Video {
  const raiCount = operation.response?.raiMediaFilteredCount ?? 0;
  const generatedVideos = operation.response?.generatedVideos ?? [];

  if (operation.error) {
    const errorText = JSON.stringify(operation.error);
    throw new Error(`Veo operation failed: ${errorText}`);
  }

  if (raiCount > 0 && generatedVideos.length === 0) {
    const reasons = operation.response?.raiMediaFilteredReasons?.join(', ') || 'content policy violation';
    throw new Error(`Video was blocked by safety filters: ${reasons}`);
  }

  const video = generatedVideos[0]?.video;
  if (!video) {
    throw new Error('Veo completed but returned no video asset.');
  }

  return video;
}

async function downloadGeneratedVideo(ai: GoogleGenAI, video: Video, jobId: string): Promise<{ buffer: Buffer; mimeType: string }> {
  if (video.videoBytes) {
    return { buffer: Buffer.from(video.videoBytes, 'base64'), mimeType: video.mimeType || 'video/mp4' };
  }

  const downloadPath = join(tmpdir(), `${jobId}_${Date.now()}.mp4`);
  try {
    await ai.files.download({ file: video, downloadPath });
    return { buffer: await readFile(downloadPath), mimeType: video.mimeType || 'video/mp4' };
  } catch (downloadError) {
    throw new Error(`Vertex video download failed: ${downloadError instanceof Error ? downloadError.message : String(downloadError)}`);
  } finally {
    await rm(downloadPath, { force: true }).catch(() => undefined);
  }
}

export type VideoGenerationJobRecord = VideoJobDocument & {
  type: 'video';
  workerVersion?: typeof GATEWAY_VIDEO_WORKER_VERSION;
  prompt: string;
  aspectRatio?: z.infer<typeof GenerateVideoSchema>['aspectRatio'];
  firstFrameUri?: string;
  lastFrameUri?: string;
  referenceUri?: string;
  referenceUris?: string[];
  resolution?: z.infer<typeof GenerateVideoSchema>['resolution'];
  durationSeconds?: number;
  negativePrompt?: string;
  personGeneration?: VeoPersonGeneration;
  seed?: z.infer<typeof GenerateVideoSchema>['seed'];
  enhancePrompt?: boolean;
  parentId?: string;
  verifiedInputs?: VerifiedVideoInput[];
};

export async function executeVideoJob(jobId: string, job: VideoGenerationJobRecord): Promise<{ jobId: string; resultUri: string }> {
  const normalizedResolution = normalizeVideoResolution(job.resolution, job.model);
  const hasFrameInput = !!job.firstFrameUri || !!job.referenceUri || !!job.lastFrameUri;
  const normalizedDuration = normalizeVideoDuration(job.durationSeconds, normalizedResolution, hasFrameInput);
  const modelId = resolveVideoModel(job.model);
  const effectiveMode = resolveVideoJobMode(job.mode);
  const sourceVideoUri = job.payload?.sourceVideoUri || job.referenceUri || job.firstFrameUri;
  const maskUri = job.payload?.maskTrackUri || job.payload?.maskFrameUri;
  const maskUris = maskUri ? [maskUri] : [];
  const inputUris = [
    sourceVideoUri,
    job.firstFrameUri,
    job.lastFrameUri,
    ...(job.referenceUris ?? []),
    ...maskUris,
  ].filter((uri): uri is string => !!uri);
  const serverEstimatedCost = estimateVideoCost(normalizedDuration, modelId, effectiveMode, normalizedResolution);

  await syncVideoJobUpdate(jobId, {
    id: jobId,
    userId: job.userId,
    status: 'processing',
    type: 'video',
    prompt: job.prompt,
    model: modelId,
    mode: effectiveMode,
    progress: 0,
    costEstimate: job.costEstimate ?? serverEstimatedCost,
    costReservationId: job.costReservationId,
    inputUris,
    maskUris,
    payload: {
      prompt: job.prompt,
      sourceVideoUri,
      maskFrameUri: job.payload?.maskFrameUri,
      maskTrackUri: job.payload?.maskTrackUri,
      frameRange: job.payload?.frameRange,
      cameraPhysics: job.payload?.cameraPhysics,
    },
    maskMetadata: {
      mode: effectiveMode,
      sourceVideoUri,
      maskFrameUri: job.payload?.maskFrameUri,
      maskTrackUri: job.payload?.maskTrackUri,
      frameRange: job.payload?.frameRange,
      hasTemporalMask: effectiveMode === 'temporal_inpaint',
    },
    metadata: {
      model: modelId,
      resolution: normalizedResolution,
      durationSeconds: normalizedDuration,
      aspectRatio: normalizeVideoAspectRatio(job.aspectRatio ?? '16:9'),
      referenceCount: job.referenceUris?.length ?? 0,
      hasFirstFrame: !!job.firstFrameUri || !!job.referenceUri,
      hasLastFrame: !!job.lastFrameUri,
      mode: effectiveMode,
      hasTemporalMask: effectiveMode === 'temporal_inpaint',
      sourceVideoUri,
      maskFrameUri: job.payload?.maskFrameUri,
      maskTrackUri: job.payload?.maskTrackUri,
      frameRange: job.payload?.frameRange,
    },
    updatedAt: new Date().toISOString(),
  });

  let providerSubmissionAttempted = false;
  try {
    const ai = getAiClient('video');
    const image = toImage(job.firstFrameUri || job.referenceUri);
    const referenceImages = toReferenceImages(job.referenceUris);
    const personGeneration = normalizePersonGeneration(job.personGeneration);
    const config: Record<string, unknown> = {
      numberOfVideos: 1,
      aspectRatio: normalizeVideoAspectRatio(job.aspectRatio ?? '16:9'),
      durationSeconds: normalizedDuration,
      resolution: normalizedResolution,
      ...(job.negativePrompt ? { negativePrompt: job.negativePrompt } : {}),
      ...(normalizeVideoSeed(job.seed) !== undefined ? { seed: normalizeVideoSeed(job.seed) } : {}),
      ...(job.enhancePrompt !== undefined ? { enhancePrompt: job.enhancePrompt } : {}),
      ...(personGeneration ? { personGeneration } : {}),
      ...(job.lastFrameUri ? { lastFrame: toImage(job.lastFrameUri) } : {}),
      ...(referenceImages ? { referenceImages } : {}),
    };
    if (effectiveMode === 'temporal_inpaint' && sourceVideoUri && maskUri) {
      config.sourceVideo = { uri: sourceVideoUri, mimeType: 'video/mp4' };
      config.maskVideo = { uri: maskUri, mimeType: 'image/png' };
      config.frameRange = job.payload?.frameRange;
    }

    providerSubmissionAttempted = true;
    let operation = await ai.models.generateVideos({
      model: modelId,
      // SDK 3.3 uses source for both text-to-video and image-to-video requests.
      source: { prompt: job.prompt, ...(image ? { image } : {}) },
      config: config as Parameters<typeof ai.models.generateVideos>[0]['config'],
    });

    await syncVideoJobUpdate(jobId, {
      operationName: operation.name,
      progress: 5,
      updatedAt: new Date().toISOString(),
    });

    operation = await pollVideoOperation(ai, operation, jobId);
    const video = extractGeneratedVideo(operation);
    const downloadedVideo = await downloadGeneratedVideo(ai, video, jobId);
    const outputUri = await uploadToStorage(
      job.userId,
      downloadedVideo.buffer,
      extensionForMime(downloadedVideo.mimeType, 'mp4'),
      downloadedVideo.mimeType,
      {
        projectId: job.projectId,
        sessionId: job.sessionId,
        jobId,
        category: 'video',
        purpose: 'outputs',
      },
    );

    await syncVideoJobUpdate(jobId, {
      status: 'processing',
      providerSubmissionState: 'succeeded_pending_settlement',
      resultUri: outputUri,
      updatedAt: new Date().toISOString(),
    });
    if (job.costReservationId) {
      await finalizeOperationReservation({
        userId: job.userId,
        operationId: job.costReservationId,
        outcome: 'SETTLED',
        jobId,
      });
    }

    await syncVideoJobUpdate(jobId, {
      status: 'completed',
      resultUri: outputUri,
        downloadUrl: outputUri,
        videoUrl: outputUri,
        url: outputUri,
        progress: 100,
        actualCost: job.costEstimate ?? serverEstimatedCost,
        output: {
          url: outputUri,
          metadata: {
            model: modelId,
            aspectRatio: normalizeVideoAspectRatio(job.aspectRatio ?? '16:9'),
          resolution: normalizedResolution,
          durationSeconds: normalizedDuration,
          mime_type: downloadedVideo.mimeType,
          hasFirstFrame: !!image,
          hasLastFrame: !!job.lastFrameUri,
            referenceCount: referenceImages?.length ?? 0,
            mode: effectiveMode,
            hasTemporalMask: effectiveMode === 'temporal_inpaint',
          },
        },
        metadata: {
          model: modelId,
          aspectRatio: normalizeVideoAspectRatio(job.aspectRatio ?? '16:9'),
          resolution: normalizedResolution,
          durationSeconds: normalizedDuration,
          mimeType: downloadedVideo.mimeType,
          hasFirstFrame: !!image,
          hasLastFrame: !!job.lastFrameUri,
          referenceCount: referenceImages?.length ?? 0,
          mode: effectiveMode,
          hasTemporalMask: effectiveMode === 'temporal_inpaint',
        },
        completedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

    // ISSUE-1381: video completions never metered usage — recordUsage was only
    // wired into the image path, so the video meter stayed at 0 despite real
    // generations. Meter by rendered duration (matches getUsageStats).
    await recordUsage(job.userId, 'video', normalizedDuration, job.projectId);

    return { jobId, resultUri: outputUri };
  } catch (error: unknown) {
    const gatewayError = recordGatewayFailure('Video generation', jobId, error);
    const isCancelled = error instanceof HttpsError
      ? error.code === 'cancelled'
      : false;
    let reconciliationRequired = providerSubmissionAttempted;
    if (!providerSubmissionAttempted && job.costReservationId) {
      try {
        await finalizeOperationReservation({
          userId: job.userId,
          operationId: job.costReservationId,
          outcome: 'VOIDED',
          jobId,
        });
        reconciliationRequired = false;
      } catch {
        reconciliationRequired = true;
      }
    }
    await syncVideoJobUpdate(jobId, {
      status: isCancelled ? 'cancelled' : 'failed',
      error: gatewayError.message,
      errorCode: gatewayError.code,
      providerSubmissionState: providerSubmissionAttempted ? 'ambiguous_or_failed' : 'not_submitted',
      reconciliationRequired,
      ...(isCancelled ? { cancelledAt: new Date().toISOString() } : {}),
      updatedAt: new Date().toISOString(),
    });
    throw gatewayError;
  }
}
