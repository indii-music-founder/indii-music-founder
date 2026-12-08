/** Sidebar tabs of the timeline editor. */
export type EditorSidebarTab =
    | 'project'
    | 'tracks'
    | 'assets'
    | 'chunks'
    | 'record'
    | 'transcript'
    | 'automate'
    | 'effects'
    | 'versions';

/** Tabs whose panels need the wide sidebar. */
export const WIDE_SIDEBAR_TABS: ReadonlySet<EditorSidebarTab> = new Set(['chunks', 'record', 'transcript', 'automate', 'effects', 'versions']);
