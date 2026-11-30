import { toShareUnits } from '../finance/shareUnits.js';
import { SplitSheetFieldsSchema, type SplitSheetFields } from './templates/splitSheet.js';

/**
 * Builds split sheet v1 fields from a release's metadata (BOS plan §3.2).
 *
 * Reads `trackTitle`, `isrc`, `iswc`, `compositionSplits`, and `recordingSplits`
 * (falling back to the legacy `splits`, as the master ingestion runbook does).
 * Each split is `{ legalName, role, percentage }` (`RoyaltySplit`). Percentages
 * convert to exact basis units; shares must total exactly 100% per section.
 *
 * It never guesses: a role it cannot map, or a missing or inconsistent value,
 * is returned as an issue for the artist to fix, and no fields are produced.
 */

export interface SplitSheetFieldIssue {
    field: string;
    message: string;
}

export type SplitSheetFieldResolution =
    | { ok: true; fields: SplitSheetFields }
    | { ok: false; issues: SplitSheetFieldIssue[] };

type RawSplit = Record<string, unknown>;

/** RoyaltySplit roles → template roles. Absent keys mean "ask the artist". */
const COMPOSITION_ROLES: Record<string, SplitSheetFields['composition'][number]['role']> = {
    songwriter: 'songwriter',
    producer: 'composer',
};
const RECORDING_ROLES: Record<string, SplitSheetFields['recording'][number]['role']> = {
    performer: 'artist',
    producer: 'producer',
    songwriter: 'other',
    other: 'other',
};

function rows(value: unknown): RawSplit[] | null {
    return Array.isArray(value) ? value.filter((row): row is RawSplit => !!row && typeof row === 'object') : null;
}

function text(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function resolveSplitSheetFields(metadata: Record<string, unknown>, effectiveDate: string): SplitSheetFieldResolution {
    const issues: SplitSheetFieldIssue[] = [];
    const songTitle = text(metadata['trackTitle']);
    if (!songTitle) issues.push({ field: 'trackTitle', message: 'Add the song title.' });

    const composition = rows(metadata['compositionSplits']);
    const recording = rows(metadata['recordingSplits']) ?? rows(metadata['splits']);
    if (!composition || composition.length === 0) issues.push({ field: 'compositionSplits', message: 'Add the composition (songwriting) shares.' });
    if (!recording || recording.length === 0) issues.push({ field: 'recordingSplits', message: 'Add the master recording shares.' });

    const mapRows = <R extends string>(
        source: RawSplit[] | null,
        field: string,
        roles: Record<string, R>,
        allowed: string,
    ) => (source ?? []).map((row, index) => {
        const holderName = text(row['legalName']) ?? text(row['name']);
        const rawRole = text(row['role']) ?? '';
        const role = roles[rawRole];
        const percentage = typeof row['percentage'] === 'number' ? row['percentage'] : Number.NaN;
        const units = toShareUnits(percentage);
        // Basis units hold four decimal places; never round someone's stated share to fit.
        const representable = Number.isFinite(units) && Math.abs(percentage * 10_000 - units) < 1e-6;
        if (!holderName) issues.push({ field: `${field}[${index}].legalName`, message: 'Add this person\'s legal name.' });
        if (!role) issues.push({ field: `${field}[${index}].role`, message: `Choose a role for ${holderName ?? 'this person'} (${allowed}).` });
        if (!Number.isFinite(units) || units <= 0) {
            issues.push({ field: `${field}[${index}].percentage`, message: `Add a share above 0% for ${holderName ?? 'this person'}.` });
        } else if (!representable) {
            issues.push({ field: `${field}[${index}].percentage`, message: `Use at most four decimal places for ${holderName ?? 'this person'}'s share.` });
        }
        return { holderName: holderName ?? '', role: role as R, shareBasisUnits: units };
    });

    const compositionRows = mapRows(composition, 'compositionSplits', COMPOSITION_ROLES, 'songwriter or producer');
    const recordingRows = mapRows(recording, 'recordingSplits', RECORDING_ROLES, 'performer, producer, songwriter, or other');
    if (issues.length > 0) return { ok: false, issues };

    const candidate = {
        songTitle,
        ...(text(metadata['isrc']) ? { isrc: text(metadata['isrc']) } : {}),
        ...(text(metadata['iswc']) ? { iswc: text(metadata['iswc']) } : {}),
        effectiveDate,
        composition: compositionRows,
        recording: recordingRows,
    };
    const parsed = SplitSheetFieldsSchema.safeParse(candidate);
    if (!parsed.success) {
        return {
            ok: false,
            issues: parsed.error.issues.map(issue => ({ field: issue.path.join('.') || '(root)', message: issue.message })),
        };
    }
    return { ok: true, fields: parsed.data };
}
