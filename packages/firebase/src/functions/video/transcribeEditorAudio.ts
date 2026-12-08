/**
 * transcribeEditorAudio (ISSUE-1838): word-level transcript of one audio chunk
 * the Video Studio uploaded to the caller's own transcript folder.
 *
 * Input: { storagePath, durationSeconds } where storagePath is
 * `creative/{uid}/editor/transcripts/<file>.wav` owned by the caller.
 * Output: { words: [{ w, s, e }], language, model } — seconds within the chunk.
 * Times are validated (ordered, inside the chunk). The model is asked never to
 * invent words; silence returns an empty list.
 */
import { randomUUID } from 'crypto';
import { getStorage } from 'firebase-admin/storage';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { z } from 'zod';
import type { Models } from '@google/genai';

import { arcjetKey } from '../../config/secrets';
import { FUNCTION_INTELLIGENCE_MODELS } from '../../config/models';
import { validateAppCheckV2 } from '../../middleware/appCheck';
import { getVertexAIClient } from '../../lib/vertexClient';
import { protectAuthenticatedApiRequest } from '../security/arcjet';

const MAX_CHUNK_SECONDS = 330;

export const TranscribeRequestSchema = z.object({
    storagePath: z.string().trim().min(1).max(512),
    durationSeconds: z.number().positive().max(MAX_CHUNK_SECONDS),
}).strict();

const TranscriptSchema = z.object({
    language: z.string().max(32).optional(),
    words: z.array(z.object({
        w: z.string().min(1).max(200),
        s: z.number().nonnegative(),
        e: z.number().nonnegative(),
    }).strict()).max(6000),
}).strict();

const TRANSCRIPT_JSON_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: ['words'],
    properties: {
        language: { type: 'string' },
        words: {
            type: 'array',
            items: {
                type: 'object',
                additionalProperties: false,
                required: ['w', 's', 'e'],
                properties: {
                    w: { type: 'string' },
                    s: { type: 'number' },
                    e: { type: 'number' },
                },
            },
        },
    },
} as const;

export interface TranscribeResult {
    words: Array<{ w: string; s: number; e: number }>;
    language?: string;
    model: string;
}

/** Only the caller's own transcript uploads are readable through this function. */
export function assertOwnedTranscriptPath(storagePath: string, uid: string): void {
    const prefix = `creative/${uid}/editor/transcripts/`;
    if (!storagePath.startsWith(prefix) || storagePath.includes('..') || storagePath.includes('//') || !/\.wav$/i.test(storagePath)) {
        throw new HttpsError('permission-denied', 'Transcription is limited to your own uploaded editor audio.');
    }
}

/** Order, clamp to the chunk and drop empty or inverted words. */
export function cleanTranscriptWords(words: Array<{ w: string; s: number; e: number }>, durationSeconds: number): TranscribeResult['words'] {
    const out: TranscribeResult['words'] = [];
    for (const word of [...words].sort((a, b) => a.s - b.s)) {
        const text = word.w.trim();
        const s = Math.max(0, Math.min(durationSeconds, word.s));
        const e = Math.max(s, Math.min(durationSeconds, word.e));
        if (!text || e - s < 0.01) continue;
        const last = out[out.length - 1];
        if (last && s < last.s) continue;
        out.push({ w: text, s: Math.round(s * 1000) / 1000, e: Math.round(e * 1000) / 1000 });
    }
    return out;
}

export function createTranscribeHandler(deps: {
    models?: Pick<Models, 'generateContent'>;
    bucket?: () => { name: string; file: (path: string) => { getMetadata: () => Promise<[{ size?: string | number; contentType?: string }]> } };
} = {}) {
    return async (data: unknown, uid: string): Promise<TranscribeResult> => {
        const parsed = TranscribeRequestSchema.safeParse(data);
        if (!parsed.success) throw new HttpsError('invalid-argument', 'The transcription request is malformed.');
        const { storagePath, durationSeconds } = parsed.data;
        assertOwnedTranscriptPath(storagePath, uid);

        const bucket = (deps.bucket ?? (() => getStorage().bucket()))();
        let metadata: { size?: string | number; contentType?: string };
        try {
            [metadata] = await bucket.file(storagePath).getMetadata();
        } catch {
            throw new HttpsError('not-found', 'The uploaded audio was not found.');
        }
        if (!String(metadata.contentType ?? '').startsWith('audio/')) {
            throw new HttpsError('failed-precondition', 'The uploaded file is not audio.');
        }

        const model = FUNCTION_INTELLIGENCE_MODELS.TEXT.FAST;
        const models = deps.models ?? getVertexAIClient().models;
        const response = await models.generateContent({
            model,
            contents: [{
                role: 'user',
                parts: [
                    {
                        text: [
                            'Transcribe this speech verbatim, word by word, in the language spoken.',
                            `The audio is exactly ${durationSeconds.toFixed(3)} seconds long.`,
                            'For every spoken word return w (the word with its punctuation), s (start second) and e (end second), to the millisecond, in order.',
                            'Include filler words such as "um" and "uh" exactly as spoken. Do not add, translate, or summarize anything.',
                            'If nothing is spoken, return an empty words list. Also return the language as a BCP-47 tag.',
                        ].join('\n'),
                    },
                    { fileData: { mimeType: 'audio/wav', fileUri: `gs://${bucket.name}/${storagePath}` } },
                ],
            }],
            config: {
                responseMimeType: 'application/json',
                responseJsonSchema: TRANSCRIPT_JSON_SCHEMA,
                temperature: 1.0,
                maxOutputTokens: 32_768,
            },
        });
        if (!response.text) throw new HttpsError('internal', 'The transcription model returned nothing.');
        let decoded: unknown;
        try {
            decoded = JSON.parse(response.text);
        } catch {
            throw new HttpsError('internal', 'The transcription model returned malformed JSON.');
        }
        const result = TranscriptSchema.safeParse(decoded);
        if (!result.success) throw new HttpsError('internal', 'The transcription model returned an invalid transcript.');
        return { words: cleanTranscriptWords(result.data.words, durationSeconds), language: result.data.language, model };
    };
}

export const transcribeEditorAudio = onCall(
    { timeoutSeconds: 300, memory: '512MiB', enforceAppCheck: false, secrets: [arcjetKey] },
    async request => {
        validateAppCheckV2(request);
        if (!request.auth?.uid) throw new HttpsError('unauthenticated', 'User must be authenticated.');
        if (request.auth.token?.firebase?.sign_in_provider === 'anonymous') {
            throw new HttpsError('permission-denied', 'Anonymous accounts may not perform this operation.');
        }
        if (request.auth.token?.email_verified === false) {
            throw new HttpsError('permission-denied', 'Verified email is required.');
        }
        if (request.rawRequest) {
            const protection = await protectAuthenticatedApiRequest(request.rawRequest as never, {
                userId: request.auth.uid,
                policy: 'verified-free',
                operationId: `transcribe-editor-audio:${randomUUID()}`,
            });
            if (!protection.allowed) {
                throw new HttpsError(
                    protection.status === 429 ? 'resource-exhausted' : protection.status === 403 ? 'permission-denied' : 'unavailable',
                    protection.message,
                );
            }
        }
        return createTranscribeHandler()(request.data, request.auth.uid);
    },
);
