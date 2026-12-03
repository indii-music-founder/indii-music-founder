import { describe, expect, it } from 'vitest';
import { FULLY_GENERATED_RECORDING_REFUSED, RELEASE_DISCLOSURE_REQUIRED, validateReleaseDisclosure } from '@/services/distribution/releaseDisclosure';

describe('release disclosure', () => {
    it.each([undefined, null, {}, { isFullyAIGenerated: false }, { isFullyAIGenerated: 'false', isPartiallyAIGenerated: false }])('refuses an unanswered or malformed declaration: %j', value => {
        expect(validateReleaseDisclosure(value)).toBe(RELEASE_DISCLOSURE_REQUIRED);
    });
    it.each([false, true])('accepts an explicit partially-generated answer: %s', partial => {
        expect(validateReleaseDisclosure({ isFullyAIGenerated: false, isPartiallyAIGenerated: partial })).toBeNull();
    });
    it('refuses fully generated audio even when flags contradict', () => {
        expect(validateReleaseDisclosure({ isFullyAIGenerated: true, isPartiallyAIGenerated: true })).toBe(FULLY_GENERATED_RECORDING_REFUSED);
    });
});
