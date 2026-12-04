import { beforeEach, describe, expect, it, vi } from 'vitest';

const { callable, httpsCallable } = vi.hoisted(() => {
    const callable = vi.fn();
    return { callable, httpsCallable: vi.fn(() => callable) };
});
vi.mock('firebase/functions', () => ({ httpsCallable }));
vi.mock('@/services/firebase', () => ({ functions: { marker: 'functions' } }));

import { BenchmarkConsentService } from '@/services/privacy/BenchmarkConsentService';

const state = { optedIn: true, consentVersion: '2026-12-04', currentVersion: '2026-12-04', counting: true, updatedAt: '2026-12-04T00:00:00.000Z' };

describe('BenchmarkConsentService', () => {
    beforeEach(() => {
        callable.mockReset();
        httpsCallable.mockClear();
    });

    it('loads and saves the choice through the consent callables', async () => {
        callable.mockResolvedValue({ data: state });

        await expect(BenchmarkConsentService.load()).resolves.toEqual(state);
        expect(httpsCallable).toHaveBeenLastCalledWith({ marker: 'functions' }, 'getBenchmarkConsent');
        expect(callable).toHaveBeenLastCalledWith({});

        await expect(BenchmarkConsentService.save(true)).resolves.toEqual(state);
        expect(httpsCallable).toHaveBeenLastCalledWith({ marker: 'functions' }, 'setBenchmarkConsent');
        expect(callable).toHaveBeenLastCalledWith({ optIn: true });
    });

    it('treats a reply in the wrong shape as a failure rather than a choice', async () => {
        callable.mockResolvedValue({ data: { optedIn: true } });
        await expect(BenchmarkConsentService.load()).rejects.toThrow('getBenchmarkConsent returned an unexpected shape.');
    });
});
