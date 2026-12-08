import { describe, expect, it, vi } from 'vitest';

vi.mock('firebase-functions/v2/https', () => {
    class HttpsError extends Error { constructor(public code: string, message: string) { super(message); } }
    return { HttpsError, onCall: (_opts: unknown, handler: unknown) => handler };
});
vi.mock('firebase-admin/storage', () => ({ getStorage: vi.fn() }));
vi.mock('../../config/secrets', () => ({ arcjetKey: 'arcjet' }));
vi.mock('../../middleware/appCheck', () => ({ validateAppCheckV2: vi.fn() }));
vi.mock('../../lib/vertexClient', () => ({ getVertexAIClient: vi.fn() }));
vi.mock('../security/arcjet', () => ({ protectAuthenticatedApiRequest: vi.fn() }));

import { assertOwnedTranscriptPath, cleanTranscriptWords, createTranscribeHandler } from './transcribeEditorAudio';

const bucket = (contentType = 'audio/wav') => () => ({
    name: 'indii-test',
    file: () => ({ getMetadata: async () => [{ size: 1000, contentType }] as [{ size: number; contentType: string }] }),
});

describe('transcribeEditorAudio', () => {
    it('only reads the caller’s own transcript uploads', () => {
        expect(() => assertOwnedTranscriptPath('creative/u1/editor/transcripts/a.wav', 'u1')).not.toThrow();
        expect(() => assertOwnedTranscriptPath('creative/u2/editor/transcripts/a.wav', 'u1')).toThrow(/your own/);
        expect(() => assertOwnedTranscriptPath('creative/u1/editor/transcripts/../../x.wav', 'u1')).toThrow();
        expect(() => assertOwnedTranscriptPath('creative/u1/editor/transcripts/a.mp4', 'u1')).toThrow();
    });

    it('orders, clamps and drops empty words', () => {
        expect(cleanTranscriptWords([
            { w: 'world', s: 0.5, e: 0.9 }, { w: 'hello', s: 0.1, e: 0.4 }, { w: ' ', s: 1, e: 2 }, { w: 'late', s: 9.5, e: 12 },
        ], 10)).toEqual([{ w: 'hello', s: 0.1, e: 0.4 }, { w: 'world', s: 0.5, e: 0.9 }, { w: 'late', s: 9.5, e: 10 }]);
    });

    it('sends the owned gs:// file to the model and validates the reply', async () => {
        const generateContent = vi.fn(async () => ({ text: JSON.stringify({ language: 'en', words: [{ w: 'Hi', s: 0, e: 0.3 }] }) }));
        const handler = createTranscribeHandler({ models: { generateContent } as never, bucket: bucket() as never });
        const result = await handler({ storagePath: 'creative/u1/editor/transcripts/a.wav', durationSeconds: 3 }, 'u1');
        expect(result.words).toEqual([{ w: 'Hi', s: 0, e: 0.3 }]);
        expect(result.language).toBe('en');
        const call = (generateContent.mock.calls[0] as unknown as [{ contents: Array<{ parts: Array<{ fileData?: { fileUri: string } }> }> }])[0];
        expect(call.contents[0]!.parts[1]!.fileData!.fileUri).toBe('gs://indii-test/creative/u1/editor/transcripts/a.wav');
    });

    it('refuses non-audio files and malformed model output', async () => {
        const handler = createTranscribeHandler({ models: { generateContent: vi.fn() } as never, bucket: bucket('video/mp4') as never });
        await expect(handler({ storagePath: 'creative/u1/editor/transcripts/a.wav', durationSeconds: 3 }, 'u1')).rejects.toThrow(/not audio/);
        const bad = createTranscribeHandler({ models: { generateContent: vi.fn(async () => ({ text: '{"words":[{"w":"x"}]}' })) } as never, bucket: bucket() as never });
        await expect(bad({ storagePath: 'creative/u1/editor/transcripts/a.wav', durationSeconds: 3 }, 'u1')).rejects.toThrow(/invalid transcript/);
    });
});
