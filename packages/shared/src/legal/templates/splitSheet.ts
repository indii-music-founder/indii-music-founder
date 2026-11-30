import { z } from 'zod';
import { SHARE_UNITS_PER_PERCENT, TOTAL_SHARE_UNITS } from '../../finance/shareUnits.js';
import type { AgreementTemplate } from '../agreementTemplate.js';

/**
 * Split sheet v1 (US). Records who owns what share of a song's composition and
 * of its master recording, in exact basis units (1,000,000 = 100%).
 *
 * Wording status: APPROVED by the repository owner on 2026-11-30 (owner
 * decisions 2026-11-29: the owner reviews template wording; v1 is US-only;
 * signing happens in indii). The approved wording is frozen by a fingerprint
 * test; any change to clause text, slots, or schedules must ship as v2 and be
 * approved again.
 */

const NameSchema = z.string().trim().min(1).max(200);
const ShareUnitsSchema = z.number().int().positive().max(TOTAL_SHARE_UNITS);
const IsrcSchema = z.string().trim().transform(value => value.replace(/-/g, '').toUpperCase())
    .pipe(z.string().regex(/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/, 'ISRC must look like CC-XXX-YY-NNNNN.'));
const IswcSchema = z.string().trim().regex(/^T-?\d{3}\.?\d{3}\.?\d{3}-?\d$/, 'ISWC must look like T-123.456.789-0.');

export const RecordingShareSchema = z.object({
    holderName: NameSchema,
    role: z.enum(['artist', 'featured_artist', 'producer', 'label', 'other']),
    shareBasisUnits: ShareUnitsSchema,
}).strict();

export const CompositionShareSchema = z.object({
    holderName: NameSchema,
    role: z.enum(['songwriter', 'composer', 'lyricist', 'publisher']),
    shareBasisUnits: ShareUnitsSchema,
    pro: z.enum(['ASCAP', 'BMI', 'SESAC', 'GMR', 'None']).optional(),
    ipi: z.string().trim().regex(/^\d{9,11}$/, 'IPI must be 9 to 11 digits.').optional(),
}).strict();

const totalOf = (rows: readonly { shareBasisUnits: number }[]) => rows.reduce((sum, row) => sum + row.shareBasisUnits, 0);

export const SplitSheetFieldsSchema = z.object({
    songTitle: NameSchema,
    isrc: IsrcSchema.optional(),
    iswc: IswcSchema.optional(),
    effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Effective date must be YYYY-MM-DD.'),
    composition: z.array(CompositionShareSchema).min(1).max(50),
    recording: z.array(RecordingShareSchema).min(1).max(50),
}).strict().superRefine((fields, ctx) => {
    if (totalOf(fields.composition) !== TOTAL_SHARE_UNITS) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['composition'], message: 'Composition shares must total exactly 100%.' });
    }
    if (totalOf(fields.recording) !== TOTAL_SHARE_UNITS) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['recording'], message: 'Master recording shares must total exactly 100%.' });
    }
    for (const [stream, rows] of [['composition', fields.composition], ['recording', fields.recording]] as const) {
        const names = rows.map(row => row.holderName.toLowerCase());
        if (new Set(names).size !== names.length) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: [stream], message: 'Each person may appear once per section; combine their shares.' });
        }
    }
});
export type SplitSheetFields = z.infer<typeof SplitSheetFieldsSchema>;

/** 333334 → "33.3334%"; 500000 → "50%". Exact: basis units have four decimal places. */
export function formatSharePercent(units: number): string {
    const whole = Math.floor(units / SHARE_UNITS_PER_PERCENT);
    const fraction = String(units % SHARE_UNITS_PER_PERCENT).padStart(4, '0').replace(/0+$/, '');
    return `${whole}${fraction ? `.${fraction}` : ''}%`;
}

const ROLE_LABEL: Record<string, string> = {
    artist: 'Artist', featured_artist: 'Featured artist', producer: 'Producer', label: 'Label', other: 'Other',
    songwriter: 'Songwriter', composer: 'Composer', lyricist: 'Lyricist', publisher: 'Publisher',
};

export const SPLIT_SHEET_V1: AgreementTemplate<SplitSheetFields> = {
    templateId: 'split_sheet',
    version: 1,
    title: 'Split Sheet',
    jurisdiction: 'US',
    approval: { status: 'approved', approvedBy: 'repository owner', approvedAt: '2026-11-30T10:58:05Z' },
    fieldsSchema: SplitSheetFieldsSchema,
    clauses: [
        {
            id: 'scope',
            heading: 'What this records',
            body: 'This split sheet records how the people listed below share ownership of the song "{{songTitle}}"{{identifiers}}. It takes effect on {{effectiveDate}}.',
        },
        {
            id: 'composition',
            heading: 'Composition shares',
            body: 'Each person listed under Composition owns the stated share of the musical composition (the music and lyrics). The Composition shares total 100%.',
        },
        {
            id: 'recording',
            heading: 'Master recording shares',
            body: 'Each person listed under Master Recording owns the stated share of the sound recording. The Master Recording shares total 100%.',
        },
        {
            id: 'registration',
            heading: 'Registration',
            body: 'Each person may use this sheet to register their own share with their performing rights organization, publisher, administrator, or distributor.',
        },
        {
            id: 'changes',
            heading: 'Changes',
            body: 'These shares change only by a new split sheet signed by everyone listed on it.',
        },
        {
            id: 'accuracy',
            heading: 'Accuracy',
            body: 'Each person confirms that the information shown about them is accurate.',
        },
        {
            id: 'signing',
            heading: 'Signing',
            body: 'This sheet may be signed electronically and in separate copies, which together form one document.',
        },
    ],
    slots: fields => ({
        songTitle: fields.songTitle,
        effectiveDate: fields.effectiveDate,
        identifiers: [fields.isrc ? `ISRC ${fields.isrc}` : '', fields.iswc ? `ISWC ${fields.iswc}` : '']
            .filter(Boolean).map(text => ` (${text})`).join(''),
    }),
    schedules: fields => [
        {
            heading: 'Composition',
            lines: fields.composition.map(row => [
                `${row.holderName}: ${formatSharePercent(row.shareBasisUnits)}`,
                ROLE_LABEL[row.role],
                row.pro ? `PRO ${row.pro}` : 'PRO not provided',
                row.ipi ? `IPI ${row.ipi}` : null,
            ].filter(Boolean).join(' · ')),
        },
        {
            heading: 'Master Recording',
            lines: fields.recording.map(row => `${row.holderName}: ${formatSharePercent(row.shareBasisUnits)} · ${ROLE_LABEL[row.role]}`),
        },
    ],
};
