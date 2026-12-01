import { parseBoardroomPublicPage } from '@indii/shared';

interface BrowserHistory {
  currentIndex: number;
  entries: { id: number; url: string }[];
}

/** Pure boundary policy; Chromium's initial about:blank is not an artist destination. */
export function publicHistoryTarget(history: BrowserHistory, direction: 'back' | 'forward') {
  if (!Number.isSafeInteger(history.currentIndex) || history.currentIndex < 0
      || history.currentIndex >= history.entries.length) return undefined;
  const target = history.entries[history.currentIndex + (direction === 'back' ? -1 : 1)];
  if (!target || !Number.isSafeInteger(target.id) || target.id < 0) return undefined;
  const page = parseBoardroomPublicPage(target.url);
  return page ? { id: target.id, url: page.href } : undefined;
}
