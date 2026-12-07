/**
 * Creative gateway audio helpers: PCM extraction, WAV packing, TTS cost estimates and job replay.
 */
import { HttpsError } from 'firebase-functions/v2/https';
import { parseStorageUri } from '../../lib/storageUri';
import { createHash } from 'node:crypto';
import { getDb, getStorage } from './gatewayShared';
import { MediaGenerationError, errorMessage } from './gatewayMediaIO';

interface InteractionAudioResponse {
  output_audio?: {
    data?: string;
    mime_type?: string;
  };
}

/** Shape of a generateContent response that carries audio inlineData parts. */
interface ContentAudioResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        inlineData?: { data?: string; mimeType?: string };
        text?: string;
      }>;
    };
  }>;
}

/**
 * ISSUE-1392: extract mono PCM audio from either response shape. The TTS
 * model (gemini-3.1-flash-tts-preview) REJECTS interactions.create with
 * "400 Unsupported model interaction" — it must be called through
 * models.generateContent with a string speechConfig (prebuilt voice). The
 * generateContent response carries the audio as an inlineData part, while
 * the interactions response (used by models that DO support interactions)
 * carries output_audio. Handle both so a future model swap cannot regress.
 */
export function extractAudioPcm(response: unknown): { pcm: Buffer; sampleRate: number } {
  const interactionAudio = (response as InteractionAudioResponse)?.output_audio;
  const partAudio = (response as ContentAudioResponse)?.candidates?.[0]?.content?.parts?.find(
    (part) => part.inlineData?.data
  )?.inlineData;

  const data = interactionAudio?.data ?? partAudio?.data;
  const mimeType = interactionAudio?.mime_type ?? partAudio?.mimeType;
  if (!data) {
    throw new MediaGenerationError('audio', 'NO_AUDIO');
  }
  const sampleRateMatch = mimeType?.match(/rate=(\d+)/i);
  const sampleRate = sampleRateMatch ? Number(sampleRateMatch[1]) : 24_000;
  if (!Number.isSafeInteger(sampleRate) || sampleRate < 8_000 || sampleRate > 192_000) {
    throw new HttpsError('failed-precondition', 'The speech provider returned an invalid sample rate.');
  }
  return { pcm: Buffer.from(data, 'base64'), sampleRate };
}

/** Wrap Gemini's raw mono 16-bit PCM in a browser-playable WAV container. */
export function pcmToWav(pcm: Buffer, sampleRate: number): Buffer {
  const header = Buffer.alloc(44);
  const channels = 1;
  const bitsPerSample = 16;
  const blockAlign = channels * (bitsPerSample / 8);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * blockAlign, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function estimateTtsDurationSeconds(prompt: string): number {
  const wordCount = prompt.trim().split(/\s+/).filter(Boolean).length;
  return Math.min(600, Math.max(1, Math.ceil((wordCount / 2.5) * 1.25)));
}

/**
 * Gemini 3.1 Flash TTS pricing: $1/M text input tokens and $20/M audio output
 * tokens, with 25 audio tokens per generated second. Reserve a 25% duration
 * buffer because the provider controls pacing.
 */
export function estimateTtsCost(prompt: string): number {
  const inputTokens = Math.ceil(prompt.length / 4);
  const bufferedSeconds = estimateTtsDurationSeconds(prompt);
  const inputCost = inputTokens / 1_000_000;
  const outputCost = (bufferedSeconds * 25 * 20) / 1_000_000;
  return Math.max(0.001, Math.ceil((inputCost + outputCost) * 1_000_000) / 1_000_000);
}

export function buildAudioJobId(userId: string, requestId: string): string {
  const digest = createHash('sha256').update(`${userId}:${requestId}`).digest('hex').slice(0, 40);
  return `audio-${digest}`;
}

export function isAlreadyExistsError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const record = error as Record<string, unknown>;
  return record.code === 6 || record.code === '6' || record.code === 'already-exists'
    || errorMessage(error).toLowerCase().includes('already exists');
}

export async function replayCompletedAudioJob(
  jobId: string,
  userId: string,
): Promise<{ jobId: string; libraryAssetId: string; resultUri: string; mimeType: string }> {
  const snapshot = await getDb().collection('creative_jobs').doc(jobId).get();
  const existing = snapshot.data() as Record<string, unknown> | undefined;
  if (!snapshot.exists || existing?.userId !== userId) {
    throw new HttpsError('failed-precondition', 'The existing audio request could not be resumed.');
  }
  if (existing.status !== 'completed' || typeof existing.resultUri !== 'string') {
    const status = existing.status === 'processing' ? 'still processing' : 'already failed';
    throw new HttpsError('aborted', `This audio request is ${status}. Use a new request ID only for an intentional retry.`);
  }
  const { bucket, path } = parseStorageUri(existing.resultUri);
  await getStorage().bucket(bucket).file(path).getMetadata();
  return {
    jobId,
    libraryAssetId: jobId,
    resultUri: existing.resultUri,
    mimeType: typeof existing.mimeType === 'string' ? existing.mimeType : 'audio/wav',
  };
}
