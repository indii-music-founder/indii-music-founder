/**
 * Creative gateway shared pieces: media types and model ids, Vertex clients, Firestore and Storage
 * access, job and usage writes, request normalizers, cost estimates and cost reservations.
 */
import { HttpsError } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { z } from 'zod';
import { estimateImageGenerationCost, estimateVeoVideoCost } from '@indii/shared';
import { FUNCTION_INTELLIGENCE_MODELS } from '../../config/models';
import { getVertexAIClient } from '../../lib/vertexClient';
import { parseStorageUri } from '../../lib/storageUri';
import { GenerateImageSchema } from '../../shared/creative';
import { randomUUID as cryptoRandomUUID } from 'node:crypto';
import {
  GoogleGenAI,
} from "@google/genai";
import { type OmniVideoRequest } from './gatewayMediaIO';
export type MediaKind = 'image' | 'video' | 'audio';

export type GatewayErrorCode = 'invalid-argument' | 'permission-denied' | 'failed-precondition' | 'not-found' | 'resource-exhausted' | 'deadline-exceeded' | 'unavailable' | 'internal';

interface GeminiInlineData {
  data?: string;
  mimeType?: string;
}

interface GeminiContentPart {
  text?: string;
  thought?: boolean;
  inlineData?: GeminiInlineData;
}

interface GeminiCandidate {
  finishReason?: string;
  safetyRatings?: unknown[];
  content?: {
    parts?: GeminiContentPart[];
  };
}

export interface GeminiContentResponse {
  candidates?: GeminiCandidate[];
}

const IMAGE_MODEL_IDS = {
  fast: FUNCTION_INTELLIGENCE_MODELS.IMAGE.FAST,
  pro: FUNCTION_INTELLIGENCE_MODELS.IMAGE.GENERATION,
  legacy: 'gemini-2.5-flash-image',
} as const;

// GA model IDs (ISSUE-867) — the *-preview IDs are deprecated April 2026.
export const VIDEO_MODEL_IDS = {
  fast: 'veo-3.1-fast-generate-001',
  pro: 'veo-3.1-generate-001',
  lite: 'veo-3.1-lite-generate-001',
} as const;

type VideoModelId = typeof VIDEO_MODEL_IDS[keyof typeof VIDEO_MODEL_IDS];

const OMNI_FLASH_MODEL_ID = process.env.GEMINI_OMNI_FLASH_MODEL || FUNCTION_INTELLIGENCE_MODELS.VIDEO.OMNI;

export const VIDEO_POLL_INTERVAL_MS = Number(process.env.VIDEO_POLL_INTERVAL_MS || '5000');

export const VIDEO_MAX_POLLS = Number(process.env.VIDEO_MAX_POLLS || '90');

export const MAX_OMNI_VIDEO_INPUT_BYTES = 256 * 1024 * 1024;

export const MAX_INLINE_IMAGE_BYTES = 10 * 1024 * 1024;

export const MAX_INLINE_IMAGE_TOTAL_BYTES = 14 * 1024 * 1024;

const INLINE_IMAGE_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/heic',
  'image/heif',
  'image/gif',
  'image/bmp',
  'image/tiff',
] as const;

export type InlineImageMimeType = typeof INLINE_IMAGE_MIME_TYPES[number];

export function isInlineImageMimeType(value: string): value is InlineImageMimeType {
  return (INLINE_IMAGE_MIME_TYPES as readonly string[]).includes(value);
}

export function getMediaVertexLocation(kind: MediaKind): string {
  switch (kind) {
    case 'image':
      return process.env.VERTEX_IMAGE_LOCATION || 'global';
    case 'video':
      return process.env.VERTEX_VIDEO_LOCATION || 'us-central1';
    case 'audio':
      return process.env.VERTEX_AUDIO_LOCATION || 'global';
  }
}

export function getOmniVertexLocation(): string {
  return process.env.VERTEX_OMNI_LOCATION || 'global';
}

/**
 * Media provider policy. Creative generation is backend-only and always uses
 * Vertex AI with Application Default Credentials. The API-key path is not a
 * permitted fallback: it would create a second billing and security boundary.
 */
type MediaProvider = 'vertex';

export function getMediaProvider(): MediaProvider {
  return 'vertex';
}

export function getAiClient(kind: MediaKind): GoogleGenAI {
  // getVertexAIClient resolves the Cloud Functions project from ADC-safe
  // server environment variables (and a server default for local tests). Do
  // not read VITE_* values here: they are frontend build configuration, not
  // backend credentials or authority.
  return getVertexAIClient(undefined, getMediaVertexLocation(kind));
}

/**
 * Omni Remix is allowed to use only the same ADC-authenticated Vertex client
 * as every other creative capability. Uses its own location (default global)
 * and does not inherit the Veo location.
 */
export function getOmniAiClient(): GoogleGenAI {
  return getVertexAIClient(undefined, getOmniVertexLocation());
}

// Defer firestore and storage initialization until first use (for test compatibility)
export function getDb() {
  return admin.firestore();
}

export function getStorage() {
  return admin.storage();
}

/**
 * Helper: Upload a raw buffer to Cloud Storage and return the gs:// URI
 */
export async function uploadToStorage(
  userId: string,
  buffer: Buffer,
  extension: string,
  contentType?: string,
  options?: {
    projectId?: string;
    sessionId?: string;
    jobId?: string;
    category?: 'image' | 'video' | 'audio';
    purpose?: 'outputs' | 'intermediates' | 'thumbnails';
  }
): Promise<string> {
  const bucket = getStorage().bucket();
  const mediaCategory = options?.category || (extension === 'mp4' ? 'video' : extension === 'wav' ? 'audio' : 'image');
  const purpose = options?.purpose || 'outputs';
  const basePath = options?.projectId
    ? `creative/${userId}/projects/${options.projectId}/${mediaCategory}/${purpose}`
    : options?.sessionId || options?.jobId
      ? `creative/${userId}/video/tmp/${options.sessionId || options.jobId}/${purpose}`
      : `creative/${userId}/${mediaCategory}/${purpose}`;
  const filename = `${basePath}/${Date.now()}_${crypto.randomUUID().split('-')[0]}.${extension}`;
  const file = bucket.file(filename);
  await file.save(buffer, {
    resumable: false,
    contentType: contentType || (extension === 'mp4' ? 'video/mp4' : extension === 'wav' ? 'audio/wav' : 'image/jpeg')
  });
  return `gs://${bucket.name}/${filename}`;
}

export async function deleteStorageOutputs(uris: string[]): Promise<void> {
  await Promise.allSettled(uris.map(async uri => {
    const { bucket, path } = parseStorageUri(uri);
    await getStorage().bucket(bucket).file(path).delete({ ignoreNotFound: true });
  }));
}

/**
 * Firestore rejects any document or update containing `undefined` values
 * ("Cannot use 'undefined' as a Firestore value"). Gateway records are plain
 * JSON — no FieldValue sentinels — so an undefined-stripping JSON round-trip is
 * the canonical cleanup before every creative_jobs/videoJobs write. Missing
 * optional fields must never invalidate the write.
 */
export function stripUndefined<T>(data: T): T {
  return JSON.parse(JSON.stringify(data)) as T;
}

export async function safeDbSet(
  jobId: string,
  data: Record<string, unknown>,
  collection: string = 'creative_jobs',
) {
  try {
    // ISSUE-1365/1368: Firestore rejects documents containing `undefined`
    // values. The image job record carries optional `sessionId` (absent on
    // agent-driven Boardroom generations) and the video record has optional
    // staged fields plus an explicit `cameraPhysics: undefined` — so every
    // such write failed and was silently discarded before 961cfac28, leaving
    // the Boardroom with no record of successful generations.
    const clean = stripUndefined(data);
    await getDb().collection(collection).doc(jobId).set(clean);
  } catch (error) {
    // ISSUE-1365: this catch previously discarded the error entirely, so the
    // gateway logged only collection+jobId and the actual cause (which was
    // hiding weeks of unpersisted creative_jobs — the collection had no
    // documents newer than June while generations succeeded through August)
    // was invisible. Log the error name/code/message — never the payload.
    const err = error as { code?: string; message?: string };
    console.error('[creativeGateway] Firestore set failed (non-blocking)', {
      collection,
      jobId,
      code: err?.code ?? (error instanceof Error ? error.name : typeof error),
      reason: err?.message ?? String(error),
    });
  }
}

export async function safeDbUpdate(
  jobId: string,
  data: Record<string, unknown>,
  collection: string = 'creative_jobs',
) {
  try {
    // ISSUE-1365/1368: same undefined-strip as safeDbSet — an update carrying
    // an undefined field is also an invalid Firestore document.
    const clean = stripUndefined(data);
    await getDb().collection(collection).doc(jobId).update(clean);
  } catch (error) {
    // ISSUE-1365: same non-swallowing fix as safeDbSet — the underlying
    // Firestore failure must be visible in logs to be diagnosable.
    const err = error as { code?: string; message?: string };
    console.error('[creativeGateway] Firestore update failed (non-blocking)', {
      collection,
      jobId,
      code: err?.code ?? (error instanceof Error ? error.name : typeof error),
      reason: err?.message ?? String(error),
    });
  }
}

export async function syncVideoJobUpdate(jobId: string, data: Record<string, unknown>) {
  // ISSUE-1380: same undefined-strip as safeDbUpdate — the direct videoJobs
  // write must never reject on an absent optional field.
  const clean = stripUndefined(data);
  await getDb().collection('videoJobs').doc(jobId).update(clean);
  await safeDbUpdate(jobId, data, 'creative_jobs');
}

/**
 * ISSUE-1365: record a completed generation in the top-level `usage`
 * collection — the same record shape `trackUsage` writes — so the settings
 * usage meters (images used / video minutes / tokens) reflect real
 * generations. Previously nothing in the gateway invoked usage accounting,
 * so the meters always showed 0 despite successful generation, and the
 * collection had no records newer than June. Server-side write, fire and
 * forget (failures must never fail a successful generation); logged loudly
 * on failure so accounting gaps stay visible.
 */
export async function recordUsage(
  userId: string,
  type: 'image' | 'video' | 'chat_tokens',
  amount: number,
  project?: string,
) {
  if (!userId || amount <= 0) return;
  const recordId = `${type}_${Date.now()}_${jobIdSuffix()}`;
  try {
    await getDb().collection('usage').doc(recordId).set({
      id: recordId,
      userId,
      subscriptionId: 'gateway',
      project: project || 'default',
      type,
      amount,
      timestamp: Date.now(),
    });
  } catch (error) {
    const err = error as { code?: string; message?: string };
    console.error('[creativeGateway] Usage record failed (non-blocking)', {
      userId,
      type,
      amount,
      code: err?.code ?? (error instanceof Error ? error.name : typeof error),
      reason: err?.message ?? String(error),
    });
  }
}

function jobIdSuffix(): string {
  return cryptoRandomUUID().slice(0, 8);
}

export async function loadTrackedVideoJob(jobId: string): Promise<Record<string, unknown> | null> {
  const [videoSnap, creativeSnap] = await Promise.all([
    getDb().collection('videoJobs').doc(jobId).get(),
    getDb().collection('creative_jobs').doc(jobId).get(),
  ]);
  if (videoSnap.exists) return videoSnap.data() as Record<string, unknown>;
  if (creativeSnap.exists) return creativeSnap.data() as Record<string, unknown>;
  return null;
}

export function normalizeImageSize(imageSize?: string): '512' | '1K' | '2K' | '4K' | undefined {
  if (!imageSize) return undefined;
  if (imageSize === '0.5K') return '512';
  if (imageSize.toLowerCase() === '1k') return '1K';
  if (imageSize.toLowerCase() === '2k') return '2K';
  if (imageSize.toLowerCase() === '4k') return '4K';
  // Issue #319/#320: an unrecognized size must never silently downgrade the
  // request to 1K — that is exactly the silent-downgrade failure artists hit.
  throw new HttpsError(
    'invalid-argument',
    `Unsupported imageSize "${imageSize}". Supported: 0.5K, 1K, 2K, 4K.`
  );
}

export function normalizeThinkingLevel(thinkingLevel?: string): 'minimal' | 'high' | undefined {
  if (!thinkingLevel || thinkingLevel === 'none') return undefined;
  if (thinkingLevel === 'xhigh' || thinkingLevel === 'high' || thinkingLevel === 'medium') return 'high';
  return 'minimal';
}

export function resolveImageModel(model: z.infer<typeof GenerateImageSchema>['model']): string {
  if (model === 'pro') return IMAGE_MODEL_IDS.pro;
  // Explicit legacy only. 'lite' is NOT a silent downgrade to the 2.5 legacy
  // model (ISSUE-871) — no supported Lite image model exists, so lite resolves
  // to fast (same price tier, full capability set).
  if (model === 'legacy') return IMAGE_MODEL_IDS.legacy;
  return IMAGE_MODEL_IDS.fast;
}

export function resolveVideoModel(model: string | undefined): VideoModelId {
  if (model === VIDEO_MODEL_IDS.pro || model === 'pro' || (model?.includes('pro') ?? false)) return VIDEO_MODEL_IDS.pro;
  if (model === VIDEO_MODEL_IDS.lite || model === 'lite' || (model?.includes('lite') ?? false)) return VIDEO_MODEL_IDS.lite;
  return VIDEO_MODEL_IDS.fast;
}

/**
 * Gemini Omni Flash is GA. Keep an environment override for controlled
 * rollouts, while defaulting to the documented stable model ID.
 */
export function resolveOmniFlashModel(): string {
  return OMNI_FLASH_MODEL_ID;
}

export function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Server price of a Veo generation at January 1, 2027 rates, by model,
 * resolution and mode. Veo 3 generates sound, so sound is always priced in.
 */
export function estimateVideoCost(durationSeconds: number, model?: string, mode?: string, resolution?: string): number {
  return estimateVeoVideoCost({ model: model || 'fast', durationSeconds, resolution, mode, generateAudio: true });
}

/** Server price of an image request: model, output size and count. */
export function estimateImageCost(model: string | undefined, imageSize: string | undefined, count: number): number {
  return estimateImageGenerationCost({ model, imageSize, count });
}

export function estimateOmniVideoCost(durationSeconds: number, resolution: OmniVideoRequest['resolution']): number {
  const ratePerSecond = resolution === '360p' ? 0.034 : resolution === '1080p' ? 0.15 : resolution === '4k' ? 0.30 : 0.10;
  return Math.round(Math.max(1, durationSeconds) * ratePerSecond * 100) / 100;
}

const TEMPORAL_INPAINT_ENABLED = process.env.GEMINI_VEO_TEMPORAL_INPAINT_ENABLED === 'true';

export function supportsTemporalInpaint(modelId: string): boolean {
  return TEMPORAL_INPAINT_ENABLED || modelId.includes('temporal') || modelId.includes('inpaint');
}

export async function loadCostReservation(
  userId: string,
  costReservationId: string,
  expectedType: 'image' | 'video' = 'video',
): Promise<{ estimatedCost: number; fundedBy: 'plan' | 'credits' }> {
  const snapshot = await getDb().collection('costLedger').doc(costReservationId).get();
  if (!snapshot.exists) {
    throw new HttpsError('failed-precondition', `Missing cost reservation ${costReservationId}. Reserve cost before submitting the job.`);
  }

  const data = snapshot.data() as Record<string, unknown>;
  if (data.userId !== userId) {
    throw new HttpsError('permission-denied', 'Cost reservation does not belong to the authenticated user.');
  }
  if (data.type !== expectedType) {
    throw new HttpsError('failed-precondition', `Cost reservation type mismatch for ${expectedType} generation.`);
  }
  if (data.status !== 'APPROVED') {
    throw new HttpsError('failed-precondition', 'Cost reservation is not approved.');
  }

  const estimatedCost = typeof data.estimatedCost === 'number'
    ? data.estimatedCost
    : Number(data.estimatedCost);
  if (!Number.isFinite(estimatedCost) || estimatedCost < 0) {
    throw new HttpsError('failed-precondition', 'Cost reservation contains an invalid estimated cost.');
  }

  return { estimatedCost, fundedBy: data.fundedBy === 'credits' ? 'credits' : 'plan' };
}
