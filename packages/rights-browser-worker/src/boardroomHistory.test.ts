import { describe, expect, it } from 'vitest';
import { publicHistoryTarget } from './boardroomHistory.js';

describe('public history boundary policy (pure literal inputs)', () => {
  const entries = [{ id: 0, url: 'about:blank' }, { id: 1, url: 'https://example.com/first' },
    { id: 2, url: 'https://example.com/second' }];

  it('keeps Back at the first public page instead of selecting the initial blank page', () => {
    expect(publicHistoryTarget({ currentIndex: 1, entries }, 'back')).toBeUndefined();
  });

  it('selects the exact public history entry in either direction', () => {
    expect(publicHistoryTarget({ currentIndex: 2, entries }, 'back'))
      .toEqual({ id: 1, url: 'https://example.com/first' });
    expect(publicHistoryTarget({ currentIndex: 1, entries }, 'forward'))
      .toEqual({ id: 2, url: 'https://example.com/second' });
  });

  it('rejects Forward past the end and invalid history positions', () => {
    expect(publicHistoryTarget({ currentIndex: 2, entries }, 'forward')).toBeUndefined();
    expect(publicHistoryTarget({ currentIndex: -1, entries }, 'forward')).toBeUndefined();
  });

  it.each(['http://example.com/', 'https://127.0.0.1/', 'https://user:secret@example.com/', 'javascript:void(0)'])(
    'does not select a non-public history URL: %s', url => {
      expect(publicHistoryTarget({ currentIndex: 1, entries: [{ id: 1, url }, { id: 2, url: 'https://example.com/second' }] }, 'back'))
        .toBeUndefined();
    });
});
