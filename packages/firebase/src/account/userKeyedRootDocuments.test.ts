import { describe, expect, it } from 'vitest';
import { userKeyedRootDocuments } from './userKeyedRootDocuments';

describe('userKeyedRootDocuments (account deletion)', () => {
    it('includes the benchmark consent record, so its history goes with the account', () => {
        const db = { collection: (name: string) => ({ doc: (id: string) => ({ path: `${name}/${id}` }) }) };
        const paths = userKeyedRootDocuments(db as never, 'uid-1').map(reference => reference.path);
        expect(paths).toEqual(['users/uid-1', 'registrations/uid-1', 'benchmarkConsents/uid-1']);
    });
});
