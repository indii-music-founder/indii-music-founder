import { describe, expect, it } from 'vitest';
import {
    AGREEMENT_DISCLOSURE,
    AgreementRenderError,
    canonicalJson,
    DRAFT_BANNER,
    renderAgreement,
    sha256Hex,
    templateSlotNames,
} from './agreementTemplate.js';
import { formatSharePercent, SPLIT_SHEET_V1, type SplitSheetFields } from './templates/splitSheet.js';
import { resolveSplitSheetFields } from './splitSheetFieldResolver.js';

/** Fingerprint of the owner-approved v1 wording (2026-11-30). */
const APPROVED_V1_WORDING_SHA256 = 'ca6ef1e5cbf0e97d4e251ac5490e6152d32ddb9b2d9e32cf139d28a2b1b4c690';

const fields: SplitSheetFields = {
    songTitle: 'Water Finds a Way',
    isrc: 'USABC2600001',
    effectiveDate: '2026-11-30',
    composition: [
        { holderName: 'Ada Writer', role: 'songwriter', shareBasisUnits: 666_667, pro: 'BMI', ipi: '123456789' },
        { holderName: 'Ben Producer', role: 'composer', shareBasisUnits: 333_333 },
    ],
    recording: [
        { holderName: 'Ada Writer', role: 'artist', shareBasisUnits: 800_000 },
        { holderName: 'Ben Producer', role: 'producer', shareBasisUnits: 200_000 },
    ],
};

/** Golden text: any wording or formatting change must update this deliberately. */
const GOLDEN = `SPLIT SHEET
Template split_sheet v1 · Jurisdiction: US

1. What this records
This split sheet records how the people listed below share ownership of the song "Water Finds a Way" (ISRC USABC2600001). It takes effect on 2026-11-30.

2. Composition shares
Each person listed under Composition owns the stated share of the musical composition (the music and lyrics). The Composition shares total 100%.

3. Master recording shares
Each person listed under Master Recording owns the stated share of the sound recording. The Master Recording shares total 100%.

4. Registration
Each person may use this sheet to register their own share with their performing rights organization, publisher, administrator, or distributor.

5. Changes
These shares change only by a new split sheet signed by everyone listed on it.

6. Accuracy
Each person confirms that the information shown about them is accurate.

7. Signing
This sheet may be signed electronically and in separate copies, which together form one document.

COMPOSITION
Ada Writer: 66.6667% · Songwriter · PRO BMI · IPI 123456789
Ben Producer: 33.3333% · Composer · PRO not provided

MASTER RECORDING
Ada Writer: 80% · Artist
Ben Producer: 20% · Producer

ABOUT THIS DOCUMENT
${AGREEMENT_DISCLOSURE}
`;

describe('renderAgreement (split sheet v1)', () => {
    it('renders the exact approved golden text with the disclosure and no draft banner', () => {
        const rendered = renderAgreement(SPLIT_SHEET_V1, fields);
        expect(rendered.text).toBe(GOLDEN);
        expect(rendered.signable).toBe(true);
        expect(rendered.text).not.toContain(DRAFT_BANNER);
    });

    it('freezes the approved v1 wording: changing it requires a new version and a new approval', () => {
        expect(SPLIT_SHEET_V1.approval).toEqual({ status: 'approved', approvedBy: 'repository owner', approvedAt: '2026-11-30T10:58:05Z' });
        const wording = canonicalJson({
            clauses: SPLIT_SHEET_V1.clauses,
            title: SPLIT_SHEET_V1.title,
            jurisdiction: SPLIT_SHEET_V1.jurisdiction,
            version: SPLIT_SHEET_V1.version,
        });
        expect(sha256Hex(wording)).toBe(APPROVED_V1_WORDING_SHA256);
    });

    it('is deterministic: same fields in any key order give identical text and hashes', () => {
        const reordered = JSON.parse(JSON.stringify({ recording: fields.recording, effectiveDate: fields.effectiveDate, composition: fields.composition, isrc: fields.isrc, songTitle: fields.songTitle }));
        const a = renderAgreement(SPLIT_SHEET_V1, fields);
        const b = renderAgreement(SPLIT_SHEET_V1, reordered);
        expect(b.text).toBe(a.text);
        expect(b.contentHash).toBe(a.contentHash);
        expect(b.textHash).toBe(a.textHash);
        expect(a.textHash).toBe(sha256Hex(a.text));
        expect(a.contentHash).toMatch(/^[0-9a-f]{64}$/);
    });

    it('changes the content hash when any share changes', () => {
        const changed = { ...fields, recording: [{ ...fields.recording[0]!, shareBasisUnits: 790_000 }, { ...fields.recording[1]!, shareBasisUnits: 210_000 }] };
        expect(renderAgreement(SPLIT_SHEET_V1, changed).contentHash).not.toBe(renderAgreement(SPLIT_SHEET_V1, fields).contentHash);
    });

    it('marks any unapproved template as a draft that cannot be signed', () => {
        const draft = { ...SPLIT_SHEET_V1, approval: { status: 'draft' as const } };
        const rendered = renderAgreement(draft, fields);
        expect(rendered.signable).toBe(false);
        expect(rendered.text.startsWith(`${DRAFT_BANNER}\n\nSPLIT SHEET`)).toBe(true);
        expect(rendered.text).toContain(AGREEMENT_DISCLOSURE);
    });

    it.each([
        ['shares that do not total 100%', { ...fields, recording: [{ ...fields.recording[0]!, shareBasisUnits: 799_999 }, fields.recording[1]!] }, /recording/],
        ['the same person twice in one section', { ...fields, recording: [{ ...fields.recording[0]!, shareBasisUnits: 500_000 }, { ...fields.recording[0]!, holderName: 'ada writer', shareBasisUnits: 500_000 }] }, /recording/],
        ['an invalid ISRC', { ...fields, isrc: 'NOT-AN-ISRC' }, /isrc/],
        ['an unknown field', { ...fields, notes: 'free text' }, /\(root\)|notes/],
    ])('refuses %s', (_label, input, issuePattern) => {
        try {
            renderAgreement(SPLIT_SHEET_V1, input);
            throw new Error('expected a render error');
        } catch (error) {
            expect(error).toBeInstanceOf(AgreementRenderError);
            expect((error as AgreementRenderError).issues.join(' ')).toMatch(issuePattern);
        }
    });

    it('cannot be pushed into new clauses or slots through field text', () => {
        const hostile = { ...fields, songTitle: 'Song\n\n8. Extra clause {{effectiveDate}}' };
        const { text } = renderAgreement(SPLIT_SHEET_V1, hostile);
        expect(text).toContain('"Song 8. Extra clause effectiveDate"');
        expect(text).not.toContain('\n8. Extra clause');
    });

    it('declares exactly the slots its clauses use', () => {
        expect(templateSlotNames(SPLIT_SHEET_V1)).toEqual(Object.keys(SPLIT_SHEET_V1.slots(fields)).sort());
    });
});

describe('helpers', () => {
    it('formats basis units exactly', () => {
        expect(formatSharePercent(1_000_000)).toBe('100%');
        expect(formatSharePercent(500_000)).toBe('50%');
        expect(formatSharePercent(333_334)).toBe('33.3334%');
        expect(formatSharePercent(12_500)).toBe('1.25%');
        expect(formatSharePercent(1)).toBe('0.0001%');
    });

    it('produces canonical JSON independent of key order and skips undefined', () => {
        expect(canonicalJson({ b: 1, a: { d: [2, { z: 1, y: 2 }], c: undefined } })).toBe('{"a":{"d":[2,{"y":2,"z":1}]},"b":1}');
    });
});

describe('resolveSplitSheetFields', () => {
    const metadata = {
        trackTitle: 'Water Finds a Way',
        isrc: 'US-ABC-26-00001',
        compositionSplits: [
            { legalName: 'Ada Writer', role: 'songwriter', percentage: 50, email: 'ada@example.com' },
            { legalName: 'Ben Producer', role: 'producer', percentage: 50, email: 'ben@example.com' },
        ],
        recordingSplits: [
            { legalName: 'Ada Writer', role: 'performer', percentage: 70 },
            { legalName: 'Ben Producer', role: 'producer', percentage: 30 },
        ],
    };

    it('maps release metadata to exact fields without carrying emails into the document', () => {
        const resolved = resolveSplitSheetFields(metadata, '2026-11-30');
        if (!resolved.ok) throw new Error(JSON.stringify(resolved.issues));
        expect(resolved.fields).toEqual({
            songTitle: 'Water Finds a Way',
            isrc: 'USABC2600001',
            effectiveDate: '2026-11-30',
            composition: [
                { holderName: 'Ada Writer', role: 'songwriter', shareBasisUnits: 500_000 },
                { holderName: 'Ben Producer', role: 'composer', shareBasisUnits: 500_000 },
            ],
            recording: [
                { holderName: 'Ada Writer', role: 'artist', shareBasisUnits: 700_000 },
                { holderName: 'Ben Producer', role: 'producer', shareBasisUnits: 300_000 },
            ],
        });
        expect(renderAgreement(SPLIT_SHEET_V1, resolved.fields).text).not.toContain('example.com');
    });

    it('falls back to legacy splits for the master recording', () => {
        const { recordingSplits: _omit, ...legacy } = metadata;
        const resolved = resolveSplitSheetFields({ ...legacy, splits: metadata.recordingSplits }, '2026-11-30');
        expect(resolved.ok).toBe(true);
    });

    it('asks instead of guessing when a composition role cannot be mapped', () => {
        const resolved = resolveSplitSheetFields({
            ...metadata,
            compositionSplits: [{ legalName: 'Ada Writer', role: 'performer', percentage: 100 }],
        }, '2026-11-30');
        expect(resolved).toEqual({ ok: false, issues: [{ field: 'compositionSplits[0].role', message: 'Choose a role for Ada Writer (songwriter or producer).' }] });
    });

    it('reports every missing piece at once', () => {
        const resolved = resolveSplitSheetFields({ compositionSplits: [{ role: 'songwriter', percentage: 0 }] }, '2026-11-30');
        if (resolved.ok) throw new Error('expected issues');
        expect(resolved.issues.map(issue => issue.field)).toEqual([
            'trackTitle', 'recordingSplits', 'compositionSplits[0].legalName', 'compositionSplits[0].percentage',
        ]);
    });

    it('refuses shares with more precision than basis units hold instead of rounding them to 100%', () => {
        const resolved = resolveSplitSheetFields({
            ...metadata,
            recordingSplits: [{ legalName: 'Ada Writer', role: 'performer', percentage: 33.33333 }, { legalName: 'Ben', role: 'producer', percentage: 66.66666 }],
        }, '2026-11-30');
        expect(resolved).toEqual({ ok: false, issues: [
            { field: 'recordingSplits[0].percentage', message: "Use at most four decimal places for Ada Writer's share." },
            { field: 'recordingSplits[1].percentage', message: "Use at most four decimal places for Ben's share." },
        ] });
    });

    it('refuses four-decimal shares that do not total exactly 100%', () => {
        const resolved = resolveSplitSheetFields({
            ...metadata,
            recordingSplits: [{ legalName: 'Ada Writer', role: 'performer', percentage: 33.3333 }, { legalName: 'Ben', role: 'producer', percentage: 66.6666 }],
        }, '2026-11-30');
        if (resolved.ok) throw new Error('expected issues');
        expect(resolved.issues).toEqual([{ field: 'recording', message: 'Master recording shares must total exactly 100%.' }]);
    });
});
