import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { InstagramOAuthCallback } from '@/modules/analytics/components/InstagramOAuthCallback';
import { rememberMetaOAuthReturn } from '@/services/analytics/metaOAuthReturn';

const service = vi.hoisted(() => ({
    beginCallback: vi.fn(),
    finalizePageSelection: vi.fn(),
    initiateOAuth: vi.fn(),
}));

vi.mock('@/services/analytics/InstagramAnalyticsService', () => ({
    instagramAnalyticsService: service,
}));

function renderCallback(url = '/auth/instagram/callback?code=oauth-code&state=csrf-state') {
    return render(
        <MemoryRouter initialEntries={[url]}>
            <Routes>
                <Route path="/auth/instagram/callback" element={<InstagramOAuthCallback />} />
                <Route path="/analytics" element={<p>Analytics destination</p>} />
                <Route path="/marketing" element={<p>Marketing destination</p>} />
            </Routes>
        </MemoryRouter>,
    );
}

describe('InstagramOAuthCallback', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        window.sessionStorage.clear();
    });
    afterEach(() => vi.useRealTimers());

    it('shows server-provided Page choices and finalizes the selected opaque intent', async () => {
        service.beginCallback.mockResolvedValue({
            kind: 'page_selection_required',
            intentId: 'intent_123',
            pages: [
                { facebookPageId: 'page-1', facebookPageName: 'indii', instagramBusinessAccountId: 'ig-1', instagramUsername: 'indii_music' },
                { facebookPageId: 'page-2', facebookPageName: 'other', instagramBusinessAccountId: 'ig-2' },
            ],
        });
        service.finalizePageSelection.mockResolvedValue(undefined);

        renderCallback();

        expect(await screen.findByText('Available Pages')).toBeInTheDocument();
        expect(service.beginCallback).toHaveBeenCalledWith('oauth-code', 'csrf-state');
        fireEvent.click(screen.getByRole('radio', { name: /other/i }));
        fireEvent.click(screen.getByRole('button', { name: 'Connect selected account' }));
        expect(await screen.findByText('Analytics destination')).toBeInTheDocument();
        expect(service.finalizePageSelection).toHaveBeenCalledWith('intent_123', 'page-2');
    });

    it('renders an explicit error for an incomplete provider callback', async () => {
        renderCallback('/auth/instagram/callback?state=csrf-state');
        expect(await screen.findByRole('alert')).toHaveTextContent('complete authorization response');
        expect(service.beginCallback).not.toHaveBeenCalled();
    });

    it('requests broader access only after the user chooses the business Page retry', async () => {
        service.beginCallback.mockRejectedValue(Object.assign(new Error('No Pages returned'), {
            details: { code: 'META_BUSINESS_PAGE_PERMISSION_REQUIRED' },
        }));
        service.initiateOAuth.mockResolvedValue(undefined);
        renderCallback();

        const retry = await screen.findByRole('button', { name: 'Connect with Meta business access' });
        expect(service.initiateOAuth).not.toHaveBeenCalled();
        fireEvent.click(retry);
        expect(service.initiateOAuth).toHaveBeenCalledWith({ businessPage: true });
    });

    it('offers a way back to Analytics when the connection exchange never settles', async () => {
        vi.useFakeTimers();
        service.beginCallback.mockReturnValue(new Promise(() => {}));
        renderCallback();

        expect(screen.getByText(/Securely finishing your Instagram connection/)).toBeInTheDocument();
        await act(async () => { vi.advanceTimersByTime(45_000); });
        expect(screen.getByRole('alert')).toHaveTextContent('taking too long');
        fireEvent.click(screen.getByRole('button', { name: 'Return to Analytics' }));
        expect(screen.getByText('Analytics destination')).toBeInTheDocument();
    });

    describe('a connection started from Marketing → Ad Buying (ISSUE-1776)', () => {
        beforeEach(() => rememberMetaOAuthReturn('ad-buying'));

        it('returns to Marketing once connected, not to Analytics', async () => {
            service.beginCallback.mockResolvedValue({ kind: 'connected' });
            renderCallback();
            expect(await screen.findByText('Marketing destination')).toBeInTheDocument();
        });

        it('returns to Marketing after the Page choice too', async () => {
            service.beginCallback.mockResolvedValue({
                kind: 'page_selection_required',
                intentId: 'intent_9',
                pages: [{ facebookPageId: 'page-1', facebookPageName: 'indii', instagramBusinessAccountId: 'ig-1' }],
            });
            service.finalizePageSelection.mockResolvedValue(undefined);
            renderCallback();
            fireEvent.click(await screen.findByRole('button', { name: 'Connect selected account' }));
            expect(await screen.findByText('Marketing destination')).toBeInTheDocument();
        });

        it('keeps the ad permissions and the way back on the business Page retry', async () => {
            service.beginCallback.mockRejectedValue(Object.assign(new Error('No Pages returned'), {
                details: { code: 'META_BUSINESS_PAGE_PERMISSION_REQUIRED' },
            }));
            service.initiateOAuth.mockResolvedValue(undefined);
            renderCallback();
            fireEvent.click(await screen.findByRole('button', { name: 'Connect with Meta business access' }));
            expect(service.initiateOAuth).toHaveBeenCalledWith({
                businessPage: true,
                extraScopes: ['ads_management', 'ads_read'],
                returnTo: 'ad-buying',
            });
        });

        it('offers the way back to Marketing on an error', async () => {
            renderCallback('/auth/instagram/callback?error=access_denied');
            expect(await screen.findByRole('alert')).toHaveTextContent('declined');
            fireEvent.click(screen.getByRole('button', { name: 'Return to Marketing' }));
            expect(screen.getByText('Marketing destination')).toBeInTheDocument();
        });
    });
});
