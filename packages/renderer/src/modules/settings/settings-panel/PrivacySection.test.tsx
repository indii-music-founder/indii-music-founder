import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { loadDoNotSell, saveDoNotSell, loadBenchmark, saveBenchmark, toast } = vi.hoisted(() => ({
    loadDoNotSell: vi.fn(),
    saveDoNotSell: vi.fn(),
    loadBenchmark: vi.fn(),
    saveBenchmark: vi.fn(),
    toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock('@/services/privacy/PrivacyPreferencesService', () => ({
    PrivacyPreferencesService: { loadDoNotSell, saveDoNotSell },
}));
vi.mock('@/services/privacy/BenchmarkConsentService', () => ({
    BenchmarkConsentService: { load: loadBenchmark, save: saveBenchmark },
}));
vi.mock('@/core/store', () => ({
    useStore: (selector: (s: { user: { uid: string } }) => unknown) => selector({ user: { uid: 'u1' } }),
}));
vi.mock('@/core/context/ToastContext', () => ({ useToast: () => toast }));

import PrivacySection from '@/modules/settings/settings-panel/PrivacySection';
import { getConsentPreferences } from '@/services/privacy/consent';

const consent = (overrides: Partial<{ optedIn: boolean; consentVersion: string | null; counting: boolean }>) => ({
    optedIn: false,
    consentVersion: null,
    currentVersion: '2026-12-04',
    counting: false,
    updatedAt: null,
    ...overrides,
});

describe('PrivacySection', () => {
    beforeEach(() => {
        localStorage.clear();
        loadDoNotSell.mockReset();
        saveDoNotSell.mockReset();
        loadBenchmark.mockReset();
        saveBenchmark.mockReset();
        loadBenchmark.mockResolvedValue(consent({}));
        toast.success.mockClear();
        toast.error.mockClear();
    });

    it('lets the user turn error reports on and off after the cookie banner', () => {
        loadDoNotSell.mockResolvedValueOnce(false);
        render(<PrivacySection />);
        const toggle = screen.getByRole('switch', { name: 'Error reports' });

        expect(toggle).toHaveAttribute('aria-checked', 'false');
        fireEvent.click(toggle);
        expect(getConsentPreferences()?.errorTracking).toBe(true);
        expect(toggle).toHaveAttribute('aria-checked', 'true');

        fireEvent.click(toggle);
        expect(getConsentPreferences()?.errorTracking).toBe(false);
    });

    it('loads and saves the Do Not Sell opt-out for the account', async () => {
        loadDoNotSell.mockResolvedValueOnce(false);
        saveDoNotSell.mockResolvedValueOnce(undefined);
        render(<PrivacySection />);
        const toggle = screen.getByRole('switch', { name: /Do Not Sell or Share/ });

        await waitFor(() => expect(toggle).not.toBeDisabled());
        fireEvent.click(toggle);

        await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'));
        expect(saveDoNotSell).toHaveBeenCalledWith('u1', true);
        expect(toast.success).toHaveBeenCalled();
    });

    it('keeps the previous choice and says so when saving fails', async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        loadDoNotSell.mockResolvedValueOnce(false);
        saveDoNotSell.mockRejectedValueOnce(new Error('offline'));
        render(<PrivacySection />);
        const toggle = screen.getByRole('switch', { name: /Do Not Sell or Share/ });

        await waitFor(() => expect(toggle).not.toBeDisabled());
        fireEvent.click(toggle);

        await waitFor(() => expect(toast.error).toHaveBeenCalled());
        expect(toggle).toHaveAttribute('aria-checked', 'false');
        expect(error).toHaveBeenCalled();
    });

    it('starts the benchmark opt-in off and saves an opt-in through the server', async () => {
        loadDoNotSell.mockResolvedValueOnce(false);
        saveBenchmark.mockResolvedValueOnce(consent({ optedIn: true, consentVersion: '2026-12-04', counting: true }));
        render(<PrivacySection />);
        const toggle = screen.getByRole('switch', { name: 'Contribute to artist benchmarks' });

        await waitFor(() => expect(toggle).not.toBeDisabled());
        expect(toggle).toHaveAttribute('aria-checked', 'false');
        fireEvent.click(toggle);

        await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'));
        expect(saveBenchmark).toHaveBeenCalledWith(true);
        expect(toast.success).toHaveBeenCalledWith('Your data now counts toward benchmarks.');
    });

    it('shows an opt-in under older terms as off and asks for it again', async () => {
        loadDoNotSell.mockResolvedValueOnce(false);
        loadBenchmark.mockResolvedValue(consent({ optedIn: true, consentVersion: '2020-01-01', counting: false }));
        render(<PrivacySection />);
        const toggle = screen.getByRole('switch', { name: 'Contribute to artist benchmarks' });

        await waitFor(() => expect(toggle).not.toBeDisabled());
        expect(toggle).toHaveAttribute('aria-checked', 'false');
        expect(screen.getByText(/terms changed since you opted in/)).toBeInTheDocument();
    });

    it('keeps the benchmark choice and says so when saving fails', async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        loadDoNotSell.mockResolvedValueOnce(false);
        loadBenchmark.mockResolvedValue(consent({ optedIn: true, consentVersion: '2026-12-04', counting: true }));
        saveBenchmark.mockRejectedValueOnce(new Error('offline'));
        render(<PrivacySection />);
        const toggle = screen.getByRole('switch', { name: 'Contribute to artist benchmarks' });

        await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'));
        fireEvent.click(toggle);

        await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not save your benchmark choice. Please try again.'));
        expect(toggle).toHaveAttribute('aria-checked', 'true');
        expect(saveBenchmark).toHaveBeenCalledWith(false);
        error.mockRestore();
    });
});
