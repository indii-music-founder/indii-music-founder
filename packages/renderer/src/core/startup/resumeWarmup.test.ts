import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const loads = vi.hoisted(() => ({ loaded: [] as string[], preloadModuleScreen: vi.fn() }));

vi.mock('@/services/auth/AccountBoundaryCleanup', () => {
    loads.loaded.push('account-boundary');
    return { enforceAccountBoundaryCleanup: vi.fn() };
});
vi.mock('@/services/security/ExecApprovalService', () => {
    loads.loaded.push('exec-approvals');
    return { execApprovalService: {} };
});
vi.mock('@/modules/debug/BugReportDialog', () => {
    loads.loaded.push('bug-report-dialog');
    return { BugReportDialog: () => null };
});
vi.mock('@/components/shared/AudioVisualizer', () => {
    loads.loaded.push('audio-visualizer');
    return { AudioVisualizer: () => null };
});
vi.mock('@/modules/distribution/components/TransmissionMonitor', () => {
    loads.loaded.push('transmission-monitor');
    return { TransmissionMonitor: () => null };
});
vi.mock('@/core/AppShell', () => {
    loads.loaded.push('app-shell');
    return { default: Object.assign(() => null, { preloadModuleScreen: loads.preloadModuleScreen }) };
});

import { __resetResumeWarmupForTests, warmSignedInSurface } from '@/core/startup/resumeWarmup';
import { LAST_ACCOUNT_KEY } from '@/services/auth/lastAccountKey';

const settle = () => vi.waitFor(() => expect(loads.preloadModuleScreen).toHaveBeenCalled());

describe('warmSignedInSurface', () => {
    beforeEach(() => {
        localStorage.clear();
        __resetResumeWarmupForTests();
        loads.preloadModuleScreen.mockClear();
    });
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('loads nothing for a profile that was signed out, so the sign-in screen stays light', async () => {
        expect(warmSignedInSurface('dashboard')).toBe(false);
        await new Promise(resolve => setTimeout(resolve, 20));
        expect(loads.loaded).toEqual([]);
        expect(loads.preloadModuleScreen).not.toHaveBeenCalled();
    });

    it('starts the boundary check, the shell, its lazy parts and the landing screen together for a remembered account', async () => {
        localStorage.setItem(LAST_ACCOUNT_KEY, 'artist-1');

        expect(warmSignedInSurface('files')).toBe(true);
        await settle();
        await vi.waitFor(() => expect(loads.loaded).toHaveLength(6));

        expect(new Set(loads.loaded)).toEqual(new Set([
            'account-boundary',
            'exec-approvals',
            'app-shell',
            'bug-report-dialog',
            'audio-visualizer',
            'transmission-monitor',
        ]));
        expect(loads.preloadModuleScreen).toHaveBeenCalledWith('files');
    });

    it('runs once per page load', async () => {
        localStorage.setItem(LAST_ACCOUNT_KEY, 'artist-1');
        expect(warmSignedInSurface('dashboard')).toBe(true);
        await settle();

        expect(warmSignedInSurface('dashboard')).toBe(false);
        expect(loads.preloadModuleScreen).toHaveBeenCalledTimes(1);
    });

    it('treats unreadable storage as signed out', () => {
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('storage disabled');
        });
        expect(warmSignedInSurface('dashboard')).toBe(false);
    });
});
