import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { snapshotForCurrentPath } from '@/hooks/workspaceSnapshotNavigation';

const snapshot = { currentModule: 'creative', conversationMode: 'boardroom', creativePrompt: 'halo', activeAgents: ['legal'] } as never;

describe('snapshotForCurrentPath (ISSUE-1740)', () => {
    it.each(['/licensing', '/social', '/creative/video'])('keeps the artist on the page they opened: %s', pathname => {
        expect(snapshotForCurrentPath(snapshot, pathname)).toEqual({ creativePrompt: 'halo', activeAgents: ['legal'] });
    });

    it.each(['/', '', '/Applications/indii.music.app/Contents/Resources/app.asar/dist/renderer/index.html'])(
        'restores the other device\'s page when none was asked for: "%s"', pathname => {
            expect(snapshotForCurrentPath(snapshot, pathname)).toBe(snapshot);
        });

    it('guards every place workspace sync applies a snapshot', () => {
        const source = readFileSync(path.join(__dirname, 'useWorkspaceSync.ts'), 'utf8');
        const calls: string[] = source.match(/applyWorkspaceSnapshot\([^;]*\);/g) ?? [];
        expect(calls.length).toBeGreaterThan(0);
        expect(calls.filter(call => !call.includes('snapshotForCurrentPath'))).toEqual([]);
    });
});
