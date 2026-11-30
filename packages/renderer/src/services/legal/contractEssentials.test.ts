import { describe, expect, it } from 'vitest';
import { checkContractEssentials } from '@/services/legal/contractEssentials';

const complete = `This Agreement is entered into as of the Effective Date between Jane Doe and Acme LLC.
Term: one year. Either party may terminate on notice. Royalties are paid quarterly.
Governing law: Michigan. This is the entire agreement and changes only by a written amendment in writing signed by both parties.
It may be signed by electronic signature. Signature: ______`;

describe('checkContractEssentials', () => {
    it('reports nothing missing from a complete draft', () => {
        expect(checkContractEssentials(complete, ['Jane Doe', 'Acme LLC']).missing).toEqual([]);
    });

    it('names an unnamed party, absent clauses and unfilled placeholders', () => {
        const result = checkContractEssentials('A short deal with Jane Doe for [PAYMENT AMOUNT].', ['Jane Doe', 'Acme LLC']);
        expect(result.missing).toEqual(expect.arrayContaining(['Party named in the contract: Acme LLC', 'Governing law', 'Signature blocks', 'Electronic signature clause']));
        expect(result.placeholders).toEqual(['[PAYMENT AMOUNT]']);
    });

    it('asks for a specific use and representation when a replica right appears', () => {
        const result = checkContractEssentials(`${complete} Company may create a digital replica.`, []);
        expect(result.missing).toHaveLength(2);
    });

    it('reports a clause as present only when the text has it', () => {
        expect(checkContractEssentials(complete, []).found).toEqual({ auditRights: false, reversion: false, arbitration: false });
    });
});
