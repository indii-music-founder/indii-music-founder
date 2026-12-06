import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { founderAgreementMessage, parsePublicFounders } from './publicFounderRecord';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');

describe('founderAgreementMessage', () => {
    it('is the text whose SHA-256 the Founders Agreement names as the receipt', () => {
        const message = founderAgreementMessage('Ada Lovelace', '1.0.0', '2026-12-06T10:00:00.000Z');
        expect(message).toBe('Ada Lovelace|1.0.0|2026-12-06T10:00:00.000Z');
        expect(sha(message)).toHaveLength(64);
    });
});

describe('parsePublicFounders', () => {
    const ada = { seat: 2, name: 'Ada', joinedAt: '2026-12-06T10:00:00.000Z', verificationHash: 'a'.repeat(64), agreementVersion: '1.0.0' };
    const ben = { seat: 3, name: 'Ben', joinedAt: '2026-12-07T10:00:00.000Z', verificationHash: 'b'.repeat(64), agreementVersion: '1.0.0' };

    it('returns valid entries in seat order', () => {
        expect(parsePublicFounders({ count: 3, founders: [ben, ada] })).toEqual([ada, ben]);
    });

    it('leaves out entries with no hash (older summaries) or a malformed field, and keeps the first entry for a seat', () => {
        const legacy = { seat: 4, name: 'Cy', joinedAt: '2026-12-08T10:00:00.000Z' };
        const badHash = { ...ben, seat: 5, verificationHash: 'not-a-hash' };
        const badDate = { ...ben, seat: 6, joinedAt: 'yesterday' };
        const duplicate = { ...ada, name: 'Impostor' };
        expect(parsePublicFounders({ founders: [ada, legacy, badHash, badDate, duplicate, null, 'x'] })).toEqual([ada]);
    });

    it('returns an empty list for a missing or malformed document', () => {
        expect(parsePublicFounders(undefined)).toEqual([]);
        expect(parsePublicFounders({ count: 1 })).toEqual([]);
        expect(parsePublicFounders({ founders: 'Ada' })).toEqual([]);
    });
});
