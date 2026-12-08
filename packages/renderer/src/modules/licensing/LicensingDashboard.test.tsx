import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import LicensingDashboard from '@/modules/licensing/LicensingDashboard';

vi.mock('@/modules/licensing/hooks/useLicensing', () => ({
    useLicensing: () => ({
        licenses: [],
        requests: [],
        projectedValue: null,
        loading: false,
        licensesError: null,
        requestsError: null,
        retry: vi.fn(),
        initiateDrafting: vi.fn(),
    }),
}));
vi.mock('@/core/context/ToastContext', () => {
    const toast = { error: vi.fn(), success: vi.fn(), info: vi.fn(), promise: vi.fn() };
    return { useToast: () => toast };
});
vi.mock('@/modules/licensing/components/CatalogSearchTab', () => ({ CatalogSearchTab: () => <p>Catalog search panel</p> }));
vi.mock('@/modules/licensing/components/SyncBriefMatcher', () => ({ SyncBriefMatcher: () => <p>Brief matcher panel</p> }));
vi.mock('@/modules/licensing/components/MicroLicensingPortal', () => ({ MicroLicensingPortal: () => null }));
vi.mock('@/components/layout/ThreePanelDashboard', () => ({
    ThreePanelDashboard: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

describe('LicensingDashboard empty portfolio', () => {
    // The old "Import Agreement" only wrote a log line and "Scan Catalog" toasted a
    // scanner that never ran. Both now open real tabs on this screen.
    it('sends "Search your catalog" to the catalog tab', () => {
        render(<LicensingDashboard />);

        fireEvent.click(screen.getByRole('button', { name: /Search your catalog/ }));

        expect(screen.getByText('Catalog search panel')).toBeVisible();
    });

    it('sends "Match a sync brief" to the brief matcher', () => {
        render(<LicensingDashboard />);

        fireEvent.click(screen.getByRole('button', { name: /Match a sync brief/ }));

        expect(screen.getByText('Brief matcher panel')).toBeVisible();
    });
});
