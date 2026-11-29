import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// ISSUE-1730: firestore.rules refuses client deletes of Studio commands and of
// all responses, and each refusal closes the artist's write stream. Old relay
// records belong to the purgeRelayRecords Cloud Function.
describe('relay records are removed by the server only', () => {
    it.each(['agent/RemoteRelayService.ts', 'remote/StudioExecutorCore.ts', 'remote/studioExecutorCore.wiring.ts'])(
        '%s never deletes', file => {
            const source = readFileSync(path.resolve(__dirname, '../..', file), 'utf8');
            expect(source).not.toMatch(/\b(?:deleteDoc|writeBatch|cleanupOld)\b/);
        });
});
