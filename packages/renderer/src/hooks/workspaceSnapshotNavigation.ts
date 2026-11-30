import type { WorkspaceSnapshot } from '@/services/sync/WorkspaceSyncService';

/**
 * Where another device was does not outrank the page this artist opened. On a
 * page with its own address the snapshot restores their work but not the
 * module or the Boardroom overlay; on the home page it restores both
 * (ISSUE-1740: a desktop app in Boardroom pulled every direct web link there).
 */
export function snapshotForCurrentPath(snapshot: Partial<WorkspaceSnapshot>, pathname: string): Partial<WorkspaceSnapshot> {
    const [first] = pathname.split('/').filter(Boolean);
    // The packaged desktop app starts on a file path (…/index.html), not a page address.
    const isOwnPage = first !== undefined && !pathname.endsWith('.html');
    if (!isOwnPage) return snapshot;
    const { currentModule: _module, conversationMode: _mode, ...work } = snapshot;
    return work;
}
