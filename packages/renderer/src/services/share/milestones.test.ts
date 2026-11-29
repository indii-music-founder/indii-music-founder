import { afterEach, describe, expect, it, vi } from 'vitest';
import { claimMilestone, isMilestoneSoundEnabled, setMilestoneSoundEnabled } from '@/services/share/milestones';

describe('claimMilestone', () => {
    afterEach(() => {
        window.localStorage.clear();
    });

    it('returns true exactly once per milestone and user', () => {
        expect(claimMilestone('first-track-analyzed', 'u1')).toBe(true);
        expect(claimMilestone('first-track-analyzed', 'u1')).toBe(false);
        expect(claimMilestone('first-track-analyzed', 'u2')).toBe(true);
        expect(claimMilestone('first-release-delivered', 'u1')).toBe(true);
        expect(window.localStorage.getItem('indii:milestone:first-track-analyzed:u1')).toBeTruthy();
    });

    // Replace the whole object: on Node 25+ the test setup installs a plain
    // object, which a Storage.prototype spy never reaches (ISSUE-1732).
    it('never celebrates when storage is unavailable', () => {
        const getItem = vi.fn(() => { throw new Error('blocked'); });
        const setItem = vi.fn(() => { throw new Error('blocked'); });
        vi.stubGlobal('localStorage', { getItem, setItem });
        try {
            expect(claimMilestone('first-track-analyzed', 'u1')).toBe(false);
            // Guard against a no-op stub: the blocked path must actually be exercised.
            expect(getItem).toHaveBeenCalled();
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('never celebrates when the claim cannot be persisted', () => {
        const setItem = vi.fn(() => { throw new Error('QuotaExceededError'); });
        vi.stubGlobal('localStorage', { getItem: () => null, setItem });
        try {
            expect(claimMilestone('first-track-analyzed', 'u1')).toBe(false);
            expect(setItem).toHaveBeenCalled();
        } finally {
            vi.unstubAllGlobals();
        }
        expect(window.localStorage.getItem('indii:milestone:first-track-analyzed:u1')).toBeNull();
    });
});

describe('milestone sound preference', () => {
    afterEach(() => window.localStorage.clear());

    it('is off by default and remembers the choice', () => {
        expect(isMilestoneSoundEnabled()).toBe(false);
        setMilestoneSoundEnabled(true);
        expect(isMilestoneSoundEnabled()).toBe(true);
        setMilestoneSoundEnabled(false);
        expect(isMilestoneSoundEnabled()).toBe(false);
    });
});
