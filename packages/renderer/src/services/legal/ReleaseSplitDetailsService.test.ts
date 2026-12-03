import { describe, expect, it } from 'vitest';
import { buildMissingSplitPatch, canCompleteReleaseSplits } from '@/services/legal/ReleaseSplitDetailsService';

const date = '2026-12-03';
const composition = [{ legalName: 'A Composer', role: 'songwriter' as const, percentage: 100 }];
const legacy = [{ name: 'B Performer', role: 'performer', percentage: 100, isni: 'preserve' }];

describe('completing release split details', () => {
    it('validates a legacy recording section and writes only the missing composition section', () => {
        expect(buildMissingSplitPatch({ trackTitle: 'Song', splits: legacy }, { compositionSplits: composition }, date))
            .toEqual({ 'metadata.compositionSplits': composition });
    });

    it('prepares both missing sections for a single update without touching the rest of the release', () => {
        const recording = [{ legalName: 'B Performer', role: 'performer' as const, percentage: 100 }];
        expect(buildMissingSplitPatch({ trackTitle: 'Song', artistName: 'Artist' }, {
            compositionSplits: composition, recordingSplits: recording,
        }, date)).toEqual({
            'metadata.compositionSplits': composition,
            'metadata.recordingSplits': recording,
        });
    });

    it('refuses replacing existing splits when another save has already filled the section', () => {
        expect(() => buildMissingSplitPatch({ trackTitle: 'Song', compositionSplits: composition }, { compositionSplits: composition }, date))
            .toThrow('These splits were added elsewhere');
    });

    it('refuses incomplete totals and inconsistent spelling before writing', () => {
        const metadata = { trackTitle: 'Song', splits: legacy };
        expect(() => buildMissingSplitPatch(metadata, { compositionSplits: [{ ...composition[0]!, percentage: 99 }] }, date))
            .toThrow(/100/);
        expect(() => buildMissingSplitPatch(metadata, { compositionSplits: [{ ...composition[0]!, legalName: 'b performer' }] }, date))
            .toThrow('Use one spelling');
    });

    it('allows metadata-complete releases and protects releases being delivered or already live', () => {
        expect(canCompleteReleaseSplits('metadata_complete')).toBe(true);
        expect(canCompleteReleaseSplits('delivering')).toBe(false);
        expect(canCompleteReleaseSplits('live')).toBe(false);
        expect(canCompleteReleaseSplits('pending_review')).toBe(false);
    });
});
