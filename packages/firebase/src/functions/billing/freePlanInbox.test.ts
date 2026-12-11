import { describe, expect, it } from 'vitest';
import { canonicalInbox, freePlanInboxKey } from './freePlanInbox';

describe('canonicalInbox', () => {
  it.each([
    ['Artist@Example.com', 'artist@example.com'],
    ['artist+promo@example.com', 'artist+promo@example.com'],
    ['artist+promo@Outlook.com', 'artist@outlook.com'],
    ['artist+x@icloud.com', 'artist@icloud.com'],
    ['A.R.Tist+2@gmail.com', 'artist@gmail.com'],
    ['ar.tist@googlemail.com', 'artist@gmail.com'],
    ['first.last@example.com', 'first.last@example.com'],
  ])('maps %s to the inbox %s', (email, inbox) => {
    expect(canonicalInbox(email)).toBe(inbox);
  });

  it.each(['', 'no-at-sign', '@example.com', 'artist@', '+tag@gmail.com'])('rejects %s', (email) => {
    expect(canonicalInbox(email)).toBeNull();
    expect(freePlanInboxKey(email)).toBeNull();
  });

  it('keeps "+" mailboxes apart on domains that may treat them as separate inboxes', () => {
    expect(freePlanInboxKey('sales+eu@label.example')).not.toBe(freePlanInboxKey('sales@label.example'));
  });

  it('stores only a hash of the inbox', () => {
    const key = freePlanInboxKey('a.rtist@gmail.com');
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(key).toBe(freePlanInboxKey('artist+x@googlemail.com'));
  });
});
