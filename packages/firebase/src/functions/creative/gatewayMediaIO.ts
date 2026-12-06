/**
 * Creative gateway media input and output: reference images, interaction output extraction, the
 * Omni prompt and context budget, finish-failure classification and gateway errors.
 */
import { HttpsError } from 'firebase-functions/v2/https';
import { z } from 'zod';
import { GenerateOmniRemixSchema } from '../../shared/creative';
import {
  GoogleGenAI,
  VideoGenerationReferenceType,
  type Image,
  type VideoGenerationReferenceImage,
} from "@google/genai";
import { type GatewayErrorCode, type InlineImageMimeType, MAX_INLINE_IMAGE_BYTES, MAX_INLINE_IMAGE_TOTAL_BYTES, type MediaKind, getStorage, isInlineImageMimeType } from './gatewayShared';
export function resolveVideoJobMode(mode?: string): 'video_remix' | 'temporal_inpaint' {
  return mode === 'temporal_inpaint' ? 'temporal_inpaint' : 'video_remix';
}

export function toImage(gcsUri?: string): Image | undefined {
  return gcsUri ? { gcsUri } : undefined;
}

export function toReferenceImages(referenceUris?: string[]): VideoGenerationReferenceImage[] | undefined {
  const references = (referenceUris ?? []).slice(0, 3).map(uri => ({
    image: { gcsUri: uri },
    referenceType: VideoGenerationReferenceType.ASSET,
  }));
  return references.length > 0 ? references : undefined;
}

function parseGsUri(uri: string): { bucket: string; path: string } {
  const match = uri.match(/^gs:\/\/([^/]+)\/(.+)$/);
  if (!match) {
    throw new HttpsError('invalid-argument', `Expected a gs:// URI, got: ${uri}`);
  }
  return { bucket: match[1]!, path: match[2]! };
}

export function isOwnerScopedCreativePath(userId: string, path: string): boolean {
  return (
    path.startsWith(`creative/${userId}/`) ||
    path.startsWith(`users/${userId}/vault/`)
  );
}

async function loadReferenceImage(userId: string, uri: string): Promise<{ mimeType: InlineImageMimeType; data: string; byteLength: number }> {
  const { bucket, path } = parseGsUri(uri);
  const defaultBucket = getStorage().bucket().name;
  if (bucket !== defaultBucket) {
    throw new HttpsError('permission-denied', 'Reference media must live in this project storage bucket.');
  }
  if (!isOwnerScopedCreativePath(userId, path)) {
    throw new HttpsError('permission-denied', 'Reference media must live in your creative storage namespace.');
  }

  const file = getStorage().bucket(bucket).file(path);
  const [metadata] = await file.getMetadata();
  const contentType = metadata.contentType || 'image/png';
  if (!isInlineImageMimeType(contentType)) {
    throw new HttpsError('invalid-argument', `Reference media must use a supported raster image format, got ${contentType || 'unknown content type'}.`);
  }
  const size = Number(metadata.size || 0);
  if (!Number.isFinite(size) || size <= 0) {
    throw new HttpsError('failed-precondition', 'Reference image is empty or has invalid metadata.');
  }
  if (size > MAX_INLINE_IMAGE_BYTES) {
    throw new HttpsError('resource-exhausted', 'Reference image exceeds the 10 MiB inline-media limit.');
  }

  const [buffer] = await file.download();
  if (buffer.length !== size) {
    throw new HttpsError('failed-precondition', 'Reference image size does not match its Storage metadata.');
  }
  return { mimeType: contentType, data: buffer.toString('base64'), byteLength: buffer.length };
}

export async function loadReferenceImages(userId: string, requestData: { referenceUri?: string; referenceUris?: string[] }): Promise<{ mimeType: InlineImageMimeType; data: string; byteLength: number }[]> {
  const uris = [
    requestData.referenceUri,
    ...(requestData.referenceUris ?? []),
  ].filter((uri, index, array): uri is string => !!uri && array.indexOf(uri) === index);

  const images = await Promise.all(uris.map(uri => loadReferenceImage(userId, uri)));
  const totalBytes = images.reduce((sum, image) => sum + image.byteLength, 0);
  if (totalBytes > MAX_INLINE_IMAGE_TOTAL_BYTES) {
    throw new HttpsError('resource-exhausted', 'Combined reference images exceed the 14 MiB inline-media limit.');
  }
  return images;
}

export function extractInteractionImage(response: unknown, kind: MediaKind = 'image'): { mimeType: string; data: string } {
  const typed = response as {
    output_image?: { data?: string; mime_type?: string; mimeType?: string };
    outputs?: Array<Record<string, unknown>>;
    status?: string;
  };

  if (typed.output_image?.data) {
    return {
      data: typed.output_image.data,
      mimeType: typed.output_image.mime_type || typed.output_image.mimeType || 'image/png',
    };
  }

  for (const output of typed.outputs ?? []) {
    if (!output || typeof output !== 'object') continue;
    const imageOutput = output as {
      type?: string;
      data?: string;
      mime_type?: string;
      mimeType?: string;
      parts?: Array<Record<string, unknown>>;
    };

    if (imageOutput.type === 'image' && imageOutput.data) {
      return {
        data: imageOutput.data,
        mimeType: imageOutput.mime_type || imageOutput.mimeType || 'image/png',
      };
    }

    for (const part of imageOutput.parts ?? []) {
      const inlineData = (part as { inlineData?: { data?: string; mimeType?: string } }).inlineData;
      if (inlineData?.data) {
        return {
          data: inlineData.data,
          mimeType: inlineData.mimeType || 'image/png',
        };
      }
    }
  }

  const textPreview = (typed.outputs ?? [])
    .flatMap(output => {
      if (!output || typeof output !== 'object') return [];
      const imageOutput = output as { text?: string; parts?: Array<Record<string, unknown>> };
      const textParts = imageOutput.text ? [imageOutput.text] : [];
      const nestedTextParts = (imageOutput.parts ?? [])
        .map(part => (part as { text?: string }).text)
        .filter((text): text is string => !!text);
      return [...textParts, ...nestedTextParts];
    })
    .join(' ')
    .slice(0, 180) || undefined;

  throw new MediaGenerationError(kind, 'NO_IMAGE', textPreview);
}

export function extractInteractionMetadata(response: unknown): { textNarration?: string; thoughtSummary?: string } {
  const typed = response as {
    outputs?: Array<Record<string, unknown>>;
    steps?: Array<Record<string, unknown>>;
    thought_summary?: string;
  };
  const narration: string[] = [];
  const thoughts: string[] = typed.thought_summary ? [typed.thought_summary] : [];

  const collectContent = (entry: Record<string, unknown>, target: string[]) => {
    if (typeof entry.text === 'string') target.push(entry.text);
    if (typeof entry.summary === 'string') target.push(entry.summary);
    for (const part of (entry.parts as Array<Record<string, unknown>> | undefined) ?? []) {
      if (typeof part.text === 'string') target.push(part.text);
      if (typeof part.summary === 'string') target.push(part.summary);
    }
    for (const part of (entry.content as Array<Record<string, unknown>> | undefined) ?? []) {
      if (typeof part.text === 'string') target.push(part.text);
      if (typeof part.summary === 'string') target.push(part.summary);
    }
  };

  for (const output of typed.outputs ?? []) {
    collectContent(output, output.type === 'thought' ? thoughts : narration);
  }
  for (const step of typed.steps ?? []) {
    collectContent(step, step.type === 'thought' ? thoughts : narration);
  }

  return {
    textNarration: narration.filter(Boolean).join('\n\n') || undefined,
    thoughtSummary: thoughts.filter(Boolean).join('\n\n') || undefined,
  };
}

export type OmniVideoRequest = z.infer<typeof GenerateOmniRemixSchema>;

type OmniVideoTask = NonNullable<OmniVideoRequest['task']>;

export function resolveOmniTask(data: OmniVideoRequest): OmniVideoTask {
  if (data.task) return data.task;
  if (data.previousInteractionId || data.referenceVideoUri) return 'edit';
  if (data.firstFrameUri) return 'image_to_video';
  if (data.referenceUris?.length || data.referenceVideoUris?.length) return 'reference_to_video';
  return 'text_to_video';
}

export function buildOmniPrompt(data: OmniVideoRequest, task: OmniVideoTask): string {
  const firstFrameIndex = data.firstFrameUri ? 1 : undefined;
  const lastFrameIndex = data.lastFrameUri ? (data.firstFrameUri ? 2 : 1) : undefined;
  const referenceImageOffset = (data.firstFrameUri ? 1 : 0) + (data.lastFrameUri ? 1 : 0);
  const referenceVideoOffset = data.referenceVideoUri ? 1 : 0;
  const referenceTags = [
    ...(data.referenceUris ?? []).map((_, index) => `<IMAGE_REF_${index}>@Image${index + referenceImageOffset + 1}`),
    ...(data.referenceVideoUris ?? []).map((_, index) => `<VIDEO_REF_${index}>@Video${index + referenceVideoOffset + 1}`),
  ];
  const sourceTags = [
    ...(data.referenceVideoUri ? ['<VIDEO_0>@Video1'] : []),
    ...(firstFrameIndex ? [`<FIRST_FRAME>@Image${firstFrameIndex}`] : []),
    ...(lastFrameIndex ? [`<LAST_FRAME>@Image${lastFrameIndex}`] : []),
  ];
  const imageRolePrefix = [
    ...(sourceTags.length ? [`[# Sources ${sourceTags.join(' ')}]`] : []),
    ...(referenceTags.length ? [`[# References ${referenceTags.join(' ')}]`] : []),
  ].join(' ');
  const storyboardDirectives = [...(data.storyboard ?? [])]
    .sort((a, b) => a.timestamp - b.timestamp)
    .map((frame, index, frames) => {
      const nextTimestamp = frames[index + 1]?.timestamp ?? data.durationSeconds;
      const storyboardReferenceOrdinal = frames.slice(0, index + 1).filter(candidate => candidate.referenceUri).length - 1;
      const boardReference = frame.referenceUri
        ? ` Use storyboard concept image Image${referenceImageOffset + (data.referenceUris?.length ?? 0) + storyboardReferenceOrdinal + 1} as the visual anchor.`
        : '';
      return `[${frame.timestamp}-${nextTimestamp}s] ${frame.prompt}${boardReference}`;
    });
  const directives = [
    task !== 'edit' ? `Target duration: approximately ${data.durationSeconds} seconds.` : undefined,
    data.posePreservation !== undefined
      ? `Preserve the source pose and movement continuity at roughly ${Math.round(data.posePreservation * 100)}% strength.`
      : undefined,
    data.beatPulse !== undefined
      ? `Match visual motion to the implied beat at roughly ${Math.round(data.beatPulse * 100)}% intensity.`
      : undefined,
    data.characterXRay ? 'Maintain performer anatomy, posture, and identity consistently.' : undefined,
    data.activePosePreset ? `Use ${data.activePosePreset.replace(/_/g, ' ')} as a motion reference.` : undefined,
    data.lyricsText ? `Kinetic lyrics: "${data.lyricsText}" using ${data.typographyStyle || 'minimal-infographic'} typography` : undefined,
    data.visualizerColor ? `Visualizer color cue: ${data.visualizerColor}` : undefined,
    data.firstFrameUri ? 'Use Image1 as the starting frame.' : undefined,
    data.lastFrameUri ? `End precisely on Image${lastFrameIndex}.` : undefined,
    (data.referenceUris ?? []).length > 0
      ? 'Use the tagged images as subject/style references, not as literal starting frames unless explicitly tagged.'
      : undefined,
    (data.referenceVideoUris ?? []).length > 0
      ? 'Use the tagged video clips only as subject, motion, wardrobe, or scene references; do not edit them or reproduce their audio.'
      : undefined,
    task === 'edit' ? 'Keep everything else the same.' : undefined,
    task === 'extend' ? 'Continue seamlessly from the existing final frame, preserving subject, wardrobe, environment, lighting, motion, and camera continuity.' : undefined,
  ].filter(Boolean);

  return [
    imageRolePrefix || undefined,
    data.prompt.trim(),
    ...storyboardDirectives,
    ...directives,
  ].filter(Boolean).join('\n');
}

/** Vertex Omni 1.1 preview's input limit (not the Developer API limit). */
const OMNI_INPUT_CONTEXT_TOKENS = 131_072;

interface OmniContextBudget {
  limitTokens: number;
  currentInputTokens: number;
  previousInteractionInputTokens: number;
  totalInputTokens: number;
  accounting: 'provider-count-tokens-and-cumulative-interaction-usage';
}

/**
 * Enforce the context limit with Gemini's own tokenizer. Images and Files API
 * videos are represented as standard Content parts here because countTokens
 * accepts Content, while interactions.create has a distinct Step input shape.
 *
 * Stateful Interaction usage is cumulative according to Gemini's API. That
 * makes the completed predecessor's total_input_tokens the authoritative
 * history size for a follow-up edit; we add the exact token count of this new
 * turn before creating a billable interaction.
 */
export async function assertOmniContextBudget(
  ai: GoogleGenAI,
  modelId: string,
  prompt: string,
  referenceImages: Array<{ mimeType: string; data: string }>,
  videos: Array<{ uri: string; mimeType: string }>,
  previousInteractionInputTokens = 0,
): Promise<OmniContextBudget> {
  let countResponse: { totalTokens?: number };
  try {
    countResponse = await ai.models.countTokens({
      model: modelId,
      contents: [{
        role: 'user',
        parts: [
          ...videos.map(video => ({ fileData: { fileUri: video.uri, mimeType: video.mimeType } })),
          ...referenceImages.map(image => ({ inlineData: { mimeType: image.mimeType, data: image.data } })),
          { text: prompt },
        ],
      }],
    });
  } catch (error) {
    console.error('[generateOmniRemixV3] Provider token accounting failed', error);
    throw new HttpsError(
      'failed-precondition',
      'Gemini token accounting is temporarily unavailable, so this video request was not submitted. Please try again.',
    );
  }

  const currentInputTokens = countResponse.totalTokens;
  if (typeof currentInputTokens !== 'number' || !Number.isSafeInteger(currentInputTokens) || currentInputTokens < 0) {
    throw new HttpsError('failed-precondition', 'Gemini did not return a valid token count, so this video request was not submitted.');
  }
  if (!Number.isSafeInteger(previousInteractionInputTokens) || previousInteractionInputTokens < 0) {
    throw new HttpsError('failed-precondition', 'The prior Omni edit has no verifiable context usage. Start a new clip before continuing this edit.');
  }

  const totalInputTokens = currentInputTokens + previousInteractionInputTokens;
  if (totalInputTokens > OMNI_INPUT_CONTEXT_TOKENS) {
    throw new HttpsError(
      'resource-exhausted',
      `This Omni request uses ${totalInputTokens.toLocaleString()} input tokens; the maximum is ${OMNI_INPUT_CONTEXT_TOKENS.toLocaleString()}. Shorten the brief, remove references, or start a new edit chain.`,
    );
  }

  return {
    limitTokens: OMNI_INPUT_CONTEXT_TOKENS,
    currentInputTokens,
    previousInteractionInputTokens,
    totalInputTokens,
    accounting: 'provider-count-tokens-and-cumulative-interaction-usage',
  };
}

/** Article + noun for user-facing copy, e.g. "an image", "a video", "audio". */
const MEDIA_NOUN: Record<MediaKind, string> = {
  image: 'an image',
  video: 'a video',
  audio: 'audio',
};

type MediaFailureCategory = 'safety' | 'recitation' | 'truncated' | 'declined';

interface MediaFailureClassification {
  category: MediaFailureCategory;
  code: GatewayErrorCode;
  publicMessage: string;
}

/**
 * Map a Gemini finish reason (e.g. NO_IMAGE, IMAGE_SAFETY, RECITATION) to an
 * accurate, user-facing message and the correct callable error code.
 *
 * This is deliberately type-driven. A benign "the model declined to render this
 * prompt" (NO_IMAGE) must never be mislabeled as a settings or billing rejection
 * by downstream substring matching — that was the original defect.
 */
export function classifyMediaFinishFailure(
  kind: MediaKind,
  finishReason: string,
): MediaFailureClassification {
  const noun = MEDIA_NOUN[kind];
  const reason = (finishReason || '').toUpperCase();

  if (/SAFETY|PROHIBITED|BLOCKLIST|SPII/.test(reason)) {
    return {
      category: 'safety',
      code: 'invalid-argument',
      publicMessage: `That prompt was blocked by Google's safety filters, so no ${kind} was produced. Adjust the wording to avoid restricted or sensitive content and try again.`,
    };
  }

  if (reason.includes('RECITATION')) {
    return {
      category: 'recitation',
      code: 'invalid-argument',
      publicMessage: `Google blocked the ${kind} because it closely matched protected or copyrighted material. Try a more original prompt.`,
    };
  }

  if (reason.includes('MAX_TOKENS')) {
    return {
      category: 'truncated',
      code: 'failed-precondition',
      publicMessage: `The model ran out of room before it could finish ${noun}. Try a shorter, simpler prompt.`,
    };
  }

  // NO_IMAGE / IMAGE_OTHER / OTHER / STOP-with-no-media / unknown: the request
  // was valid but the model chose not to render. Almost always a conversational
  // or under-specified prompt, so guide the user to describe the result directly.
  return {
    category: 'declined',
    code: 'failed-precondition',
    publicMessage: `INDII couldn't create ${noun} from that prompt. Describe the ${kind} directly — the subject, style, and setting — instead of asking a question, then try again.`,
  };
}

/**
 * Raised when Gemini returns a response with no usable media part. Carries the
 * provider finish reason plus a pre-classified, user-facing message so the error
 * is handled by type — never by sniffing substrings — all the way to the client.
 */
export class MediaGenerationError extends Error {
  readonly kind: MediaKind;
  readonly finishReason: string;
  readonly category: MediaFailureCategory;
  readonly code: GatewayErrorCode;
  readonly publicMessage: string;
  readonly textPreview?: string;

  constructor(kind: MediaKind, finishReason: string, textPreview?: string) {
    const { category, code, publicMessage } = classifyMediaFinishFailure(kind, finishReason);
    // Provider detail stays in this in-memory error only. Persistence and the
    // callable response use the classified public message below.
    const detail = `No ${kind} returned from Gemini (finish reason: ${finishReason || 'unknown'})${textPreview ? `. Model text: ${textPreview}` : ''}`;
    super(detail);
    this.name = 'MediaGenerationError';
    this.kind = kind;
    this.finishReason = finishReason || 'unknown';
    this.category = category;
    this.code = code;
    this.publicMessage = publicMessage;
    this.textPreview = textPreview;
  }
}

export function extensionForMime(mimeType: string, fallback: string): string {
  const normalized = mimeType.toLowerCase();
  if (normalized === 'image/png') return 'png';
  if (normalized === 'image/jpeg' || normalized === 'image/jpg') return 'jpg';
  if (normalized === 'image/webp') return 'webp';
  if (normalized === 'video/mp4') return 'mp4';
  if (normalized === 'audio/wav' || normalized === 'audio/x-wav') return 'wav';
  if (normalized === 'audio/mpeg') return 'mp3';
  return fallback;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object') {
    const record = error as Record<string, unknown>;
    const candidate = record.message || record.error || record.details || record.cause;
    if (typeof candidate === 'string') return candidate;
    try {
      return JSON.stringify(record);
    } catch {
      return String(error);
    }
  }
  return 'Unknown Google generation error';
}

export function toGatewayError(error: unknown, context: string): HttpsError {
  if (error instanceof HttpsError) return error;

  // Pre-classified "no media returned" failures carry their own user-facing
  // message and code. Handle by type so a benign NO_IMAGE is never re-mapped to a
  // settings/billing rejection by the substring matching below.
  if (error instanceof MediaGenerationError) {
    return new HttpsError(error.code, `${context}: ${error.publicMessage}`, {
      finishReason: error.finishReason,
      category: error.category,
    });
  }

  const message = errorMessage(error);
  const status = typeof (error as { status?: unknown })?.status === 'number'
    ? (error as { status: number }).status
    : undefined;
  const errorRecord = (error && typeof error === 'object') ? error as Record<string, unknown> : {};
  const errorCode = typeof errorRecord.code === 'string' ? errorRecord.code : undefined;
  const errorStatus = typeof errorRecord.status === 'string' ? errorRecord.status : undefined;
  const combined = [
    message,
    errorCode,
    errorStatus,
    typeof errorRecord.reason === 'string' ? errorRecord.reason : undefined,
  ].filter(Boolean).join(' ');
  const lower = combined.toLowerCase();

  console.error(`[Gateway Debug] Raw Error Details for ${context}:`, { error, combined });

  let code: GatewayErrorCode = 'internal';
  let publicMessage = 'The generation service could not complete this request. Please try again.';

  if (
    lower.includes('prepayment credits are depleted') ||
    lower.includes('billing#prepay') ||
    (lower.includes('ai studio') && lower.includes('billing'))
  ) {
    code = 'resource-exhausted';
    publicMessage = 'The generation billing quota for this project is unavailable. Please try again later.';
  }
  else if (status === 401 || status === 403 || lower.includes('invalid_grant') || lower.includes('api key') || lower.includes('permission') || lower.includes('auth')) {
    code = 'permission-denied';
    publicMessage = 'The generation service is not currently authorized for this request. If developing locally, run: gcloud auth application-default login';
  }
  else if (status === 400 || lower.includes('invalid') || lower.includes('bad request') || lower.includes('safety') || lower.includes('policy') || lower.includes('blocked') || lower.includes('unsupported') || lower.includes('not supported')) {
    code = 'invalid-argument';
    publicMessage = 'The generation request was rejected. Review the inputs and try again.';
  }
  else if (status === 404 || lower.includes('not found') || lower.includes('not available')) {
    code = 'failed-precondition';
    publicMessage = 'The requested generation capability is not available for this project.';
  }
  else if (status === 429 || lower.includes('quota') || lower.includes('rate limit')) {
    code = 'resource-exhausted';
    publicMessage = 'The generation service is temporarily at capacity. Please retry shortly.';
  }
  else if (status === 503 || status === 504 || lower.includes('timeout') || lower.includes('deadline') || lower.includes('overloaded')) {
    code = 'deadline-exceeded';
    publicMessage = 'The generation service timed out. Please retry shortly.';
  }
  else if (status === 500 || lower.includes('internal error') || lower.includes('internal server error')) {
    code = 'unavailable';
    publicMessage = 'The generation service is temporarily unavailable. Please retry shortly.';
  }

  if (lower.includes('is not configured') || lower.includes('api key unavailable') || lower.includes('model not found') || lower.includes('model is not available')) {
      code = 'failed-precondition';
  }

  // Do not return raw provider codes/statuses. They are not actionable for an
  // artist and can disclose provider-internal state or rollout details.
  return new HttpsError(code, `${context}: ${publicMessage}`);
}

export function recordGatewayFailure(operation: string, jobId: string, error: unknown): HttpsError {
  const gatewayError = toGatewayError(error, `${operation} failed`);
  console.error('[creativeGateway] Generation failed', {
    operation,
    jobId,
    code: gatewayError.code,
  });
  return gatewayError;
}
