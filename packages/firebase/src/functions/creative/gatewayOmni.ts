/**
 * Creative gateway Omni helpers: previous-interaction ownership, owned video staging for Vertex,
 * interaction polling and output video retrieval.
 */
import { HttpsError } from 'firebase-functions/v2/https';
import { parseStorageUri } from '../../lib/storageUri';
import { probeDurationSeconds } from './getMediaDuration';
import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import {
  FileState,
  GoogleGenAI,
  type File as GeminiFile,
} from "@google/genai";
import { MAX_OMNI_VIDEO_INPUT_BYTES, VIDEO_MAX_POLLS, VIDEO_POLL_INTERVAL_MS, getDb, getStorage, safeDbUpdate, sleep } from './gatewayShared';
import { MediaGenerationError, isOwnerScopedCreativePath } from './gatewayMediaIO';

type OmniInteractionStatus = 'in_progress' | 'completed' | 'failed' | 'cancelled' | 'incomplete' | 'requires_action' | string;

interface OmniInteractionVideoOutput {
  type: 'video';
  data?: string;
  uri?: string;
  mime_type?: string;
}

export interface OmniInteractionResponse {
  id: string;
  status: OmniInteractionStatus;
  output_video?: OmniInteractionVideoOutput;
  outputs?: OmniInteractionVideoOutput[];
  steps?: Array<{
    type: string;
    content?: Array<{ type?: string; data?: string; uri?: string; mime_type?: string }>;
    error?: { message?: string };
  }>;
  usage?: {
    total_input_tokens?: number;
    total_output_tokens?: number;
  };
}

export function getPreviousOmniInputTokens(previousJob: Record<string, unknown> | undefined): number {
  const metadata = previousJob?.metadata;
  const usage = metadata && typeof metadata === 'object'
    ? (metadata as Record<string, unknown>).usage
    : undefined;
  const totalInputTokens = usage && typeof usage === 'object'
    ? (usage as Record<string, unknown>).total_input_tokens
    : undefined;
  return typeof totalInputTokens === 'number' ? totalInputTokens : Number.NaN;
}

export async function assertOwnedPreviousOmniInteraction(
  userId: string,
  previousJobId: string,
  previousInteractionId: string,
): Promise<Record<string, unknown>> {
  const snapshot = await getDb().collection('creative_jobs').doc(previousJobId).get();
  if (!snapshot.exists) {
    throw new HttpsError('not-found', 'Previous Omni job was not found.');
  }
  const previousJob = snapshot.data() as Record<string, unknown>;
  if (previousJob.userId !== userId) {
    throw new HttpsError('permission-denied', 'Previous Omni interaction does not belong to this user.');
  }
  if (
    previousJob.type !== 'omni-video'
    || previousJob.status !== 'completed'
    || previousJob.interactionId !== previousInteractionId
  ) {
    throw new HttpsError('failed-precondition', 'Previous Omni interaction is not available for a stateful edit.');
  }
  return previousJob;
}

async function waitForGeminiFileActive(ai: GoogleGenAI, file: GeminiFile, label: string): Promise<GeminiFile> {
  let current = file;
  for (let pollCount = 0; pollCount <= VIDEO_MAX_POLLS; pollCount += 1) {
    if (current.state === FileState.ACTIVE || (!current.state && current.uri)) return current;
    if (current.state === FileState.FAILED) {
      throw new HttpsError('failed-precondition', `${label} processing failed: ${current.error?.message || 'unknown provider error'}`);
    }
    if (pollCount === VIDEO_MAX_POLLS) break;
    if (!current.name) {
      throw new HttpsError('internal', `${label} did not return a Gemini Files resource name.`);
    }
    await sleep(VIDEO_POLL_INTERVAL_MS);
    current = await ai.files.get({ name: current.name });
  }
  throw new HttpsError('deadline-exceeded', `${label} processing timed out.`);
}

/** Validate an owner's stored video, then pass its GCS URI directly to Vertex. */
export async function prepareOwnedVideoForVertex(
  userId: string,
  gsUri: string,
  maxDurationSeconds = 10,
): Promise<{ input: { type: 'video'; uri: string; mime_type: string }; durationSeconds: number; mimeType: string }> {
  const { bucket, path } = parseStorageUri(gsUri);
  const defaultBucket = getStorage().bucket().name;
  if (bucket !== defaultBucket) {
    throw new HttpsError('permission-denied', 'Source video must live in this project storage bucket.');
  }
  if (!isOwnerScopedCreativePath(userId, path)) {
    throw new HttpsError('permission-denied', 'Source video must live in your creative storage namespace.');
  }

  const file = getStorage().bucket(bucket).file(path);
  const [metadata] = await file.getMetadata();
  const mimeType = metadata.contentType || '';
  if (!mimeType.startsWith('video/')) {
    throw new HttpsError('invalid-argument', `Omni edit input must be a video, got ${mimeType || 'unknown content type'}.`);
  }
  const size = Number(metadata.size || 0);
  if (!Number.isFinite(size) || size <= 0) {
    throw new HttpsError('failed-precondition', 'Source video is empty or has invalid metadata.');
  }
  if (size > MAX_OMNI_VIDEO_INPUT_BYTES) {
    throw new HttpsError('resource-exhausted', 'Source video exceeds the 256 MiB gateway upload limit.');
  }

  const extension = extname(path) || '.mp4';
  const tempPath = join(tmpdir(), `omni_input_${crypto.randomUUID()}${extension}`);
  try {
    await file.download({ destination: tempPath });
    let durationSeconds: number;
    try {
      durationSeconds = await probeDurationSeconds(tempPath);
    } catch (error) {
      throw new HttpsError('failed-precondition', 'Source video could not be decoded for duration validation.', error);
    }
    if (durationSeconds > maxDurationSeconds + 0.05) {
      throw new HttpsError('invalid-argument', `Gemini Omni Flash ${maxDurationSeconds === 3 ? 'reference clips' : 'edit inputs'} must be ${maxDurationSeconds} seconds or shorter.`);
    }
    return {
      input: { type: 'video', uri: gsUri, mime_type: mimeType },
      durationSeconds,
      mimeType,
    };
  } finally {
    await rm(tempPath, { force: true }).catch(() => undefined);
  }
}

export async function pollInteraction(
  ai: GoogleGenAI,
  interaction: OmniInteractionResponse,
  jobId: string,
): Promise<OmniInteractionResponse> {
  let current = interaction;
  for (let pollCount = 0; pollCount <= VIDEO_MAX_POLLS; pollCount += 1) {
    const status = current.status.toLowerCase();
    if (status === 'completed' || status === 'active') return current;
    if (['failed', 'cancelled', 'incomplete', 'requires_action'].includes(status)) {
      const providerMessage = current.steps?.find(step => step.error?.message)?.error?.message;
      throw new Error(providerMessage || `Interaction failed with status: ${status}`);
    }
    if (pollCount === VIDEO_MAX_POLLS) break;
    await sleep(VIDEO_POLL_INTERVAL_MS);
    current = await ai.interactions.get(current.id) as OmniInteractionResponse;
    const progress = 20 + Math.round(((pollCount + 1) / VIDEO_MAX_POLLS) * 50);
    await safeDbUpdate(jobId, { progress, updatedAt: new Date().toISOString() });
  }
  throw new HttpsError('deadline-exceeded', 'Gemini Omni generation timed out before the interaction completed.');
}

export function extractInteractionVideo(interaction: OmniInteractionResponse): OmniInteractionVideoOutput {
  if (interaction.output_video?.data || interaction.output_video?.uri) return interaction.output_video;
  // Vertex Interactions returns generated media in the outputs collection.
  const output = interaction.outputs?.find(item => item.type === 'video' && (item.data || item.uri));
  if (output) return output;
  for (const step of interaction.steps ?? []) {
    if (step.error?.message) throw new Error(step.error.message);
    const video = step.content?.find(content => content.type === 'video' && (content.data || content.uri));
    if (video) {
      return {
        type: 'video',
        data: video.data,
        uri: video.uri,
        mime_type: video.mime_type,
      };
    }
  }
  throw new MediaGenerationError('video', 'NO_VIDEO', 'No video output was present in the completed interaction.');
}

function geminiFileNameFromUri(uri: string): string | null {
  const match = uri.match(/(?:^|\/)files\/([A-Za-z0-9-]+)/);
  return match?.[1] ? `files/${match[1]}` : null;
}

export async function fetchInteractionVideo(
  ai: GoogleGenAI,
  interaction: OmniInteractionResponse,
): Promise<{ buffer: Buffer; mimeType: string }> {
  const output = extractInteractionVideo(interaction);
  if (output.data) {
    const buffer = Buffer.from(output.data, 'base64');
    if (buffer.length === 0) throw new MediaGenerationError('video', 'NO_VIDEO', 'Gemini returned an empty video payload.');
    return { buffer, mimeType: output.mime_type || 'video/mp4' };
  }

  const fileName = output.uri ? geminiFileNameFromUri(output.uri) : null;
  if (!fileName) {
    throw new MediaGenerationError('video', 'NO_VIDEO', 'Gemini returned an unsupported video URI.');
  }
  const generatedFile = await waitForGeminiFileActive(
    ai,
    await ai.files.get({ name: fileName }),
    'Generated video',
  );
  const tempPath = join(tmpdir(), `omni_output_${crypto.randomUUID()}.mp4`);
  try {
    await ai.files.download({ file: generatedFile, downloadPath: tempPath });
    const buffer = await readFile(tempPath);
    if (buffer.length === 0) throw new MediaGenerationError('video', 'NO_VIDEO', 'Gemini downloaded an empty video file.');
    return { buffer, mimeType: output.mime_type || generatedFile.mimeType || 'video/mp4' };
  } finally {
    await rm(tempPath, { force: true }).catch(() => undefined);
  }
}
