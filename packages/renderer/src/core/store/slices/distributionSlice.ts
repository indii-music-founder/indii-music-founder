import { StateCreator } from 'zustand';
import { DistributorConnection, DistributorId, DashboardRelease, DistributorCredentials } from '@/services/distribution/types/distributor';
import { importWithRetry } from '@/utils/dynamicImport';
import { DistributionSyncService } from '@/services/distribution/DistributionSyncService';
import type { StoreState } from '@/core/store/types';
import { getE2ELocalStorageValue, isFirebaseE2EMockEnabled } from '@/utils/e2eMode';

export interface DistributionSlice {
    distributionTab: string;
    setDistributionTab: (tab: string) => void;
    distribution: {
        connections: DistributorConnection[];
        availableDistributors: DistributorId[];
        releases: DashboardRelease[];
        loading: boolean;
        isConnecting: boolean;
        error: string | null;
    };
    fetchDistributors: () => Promise<void>;
    connectDistributor: (distributorId: DistributorId, credentials?: DistributorCredentials) => Promise<void>;
    fetchReleases: () => Promise<void>;
    setReleases: (releases: DashboardRelease[]) => void;
    subscribeToReleases: () => () => void;
}

/**
 * The distributor adapters, delivery and DDEX parsing behind DistributorService
 * are fetched when distributors are first read, not with the store (ISSUE-1780).
 */
const loadDistributorService = () =>
    importWithRetry(() => import('@/services/distribution/DistributorService')).then(module => module.DistributorService);

export const createDistributionSlice: StateCreator<DistributionSlice> = (set, get) => ({
    distributionTab: 'releases',
    setDistributionTab: (tab: string) => set({ distributionTab: tab }),
    distribution: {
        connections: [],
        availableDistributors: [],
        releases: [],
        loading: false,
        isConnecting: false,
        error: null,
    },
    fetchDistributors: async () => {
        // E2E Mock Bypass: use pre-populated connections from localStorage to skip network calls
        try {
            const e2eMock = getE2ELocalStorageValue('E2E_DISTRIBUTOR_CONNECTIONS');
            if (e2eMock) {
                const mockConnections = JSON.parse(e2eMock) as DistributorConnection[];
                const available = mockConnections.map(c => c.distributorId);
                set((state) => ({
                    distribution: {
                        ...state.distribution,
                        loading: false,
                        connections: mockConnections,
                        availableDistributors: available,
                        error: null
                    }
                }));
                return;
            }
        } catch { /* ignore parse errors */ }

        set((state) => ({ distribution: { ...state.distribution, loading: true } }));

        try {
            const DistributorService = await loadDistributorService();
            const available = DistributorService.getRegisteredDistributors();

            // Attempt to auto-connect using stored credentials for all available distributors
            await Promise.all(available.map(async (id) => {
                try {
                    await DistributorService.connect(id);
                } catch {
                    // Ignore connection failures during fetch (e.g. no credentials stored)
                }
            }));

            const connections = await DistributorService.getConnectionStatus();

            set((state) => ({
                distribution: {
                    ...state.distribution,
                    loading: false,
                    connections,
                    availableDistributors: available,
                    error: null
                }
            }));
        } catch (error: unknown) {
            set((state) => ({
                distribution: {
                    ...state.distribution,
                    loading: false,
                    error: error instanceof Error ? error.message : 'Failed to fetch distributors'
                }
            }));
        }
    },
    connectDistributor: async (distributorId: DistributorId, credentials?: DistributorCredentials) => {
        set((state) => ({ distribution: { ...state.distribution, isConnecting: true, error: null } }));

        try {
            const DistributorService = await loadDistributorService();
            await DistributorService.connect(distributorId, credentials);

            // Refresh connections after successful connect
            const connections = await DistributorService.getConnectionStatus();

            set((state) => ({
                distribution: {
                    ...state.distribution,
                    loading: false,
                    isConnecting: false,
                    connections,
                    error: null
                }
            }));
        } catch (error: unknown) {
            set((state) => ({
                distribution: {
                    ...state.distribution,
                    loading: false,
                    isConnecting: false,
                    error: error instanceof Error ? error.message : 'Failed to connect distributor'
                }
            }));
        }
    },
    fetchReleases: async () => {
        const { currentOrganizationId } = get() as StoreState;

        if (!currentOrganizationId) {
            return;
        }

        set((state) => ({ distribution: { ...state.distribution, loading: true } }));

        try {
            const releases = await DistributionSyncService.fetchReleases(currentOrganizationId);
            set((state) => ({
                distribution: {
                    ...state.distribution,
                    loading: false,
                    releases,
                    error: null
                }
            }));
        } catch (error: unknown) {
            set((state) => ({
                distribution: {
                    ...state.distribution,
                    loading: false,
                    error: error instanceof Error ? error.message : 'Failed to fetch releases'
                }
            }));
        }
    },
    setReleases: (releases: DashboardRelease[]) => {
        set((state) => ({
            distribution: {
                ...state.distribution,
                releases,
                loading: false,
                error: null
            }
        }));
    },
    subscribeToReleases: () => {
        const { currentOrganizationId } = get() as StoreState;

        if (!currentOrganizationId) {
            return () => { };
        }

        // E2E Mock Bypass: skip real Firestore listeners
        if (isFirebaseE2EMockEnabled()) {
            set((state) => ({ distribution: { ...state.distribution, loading: false, releases: [], error: null } }));
            return () => { };
        }

        set((state) => ({ distribution: { ...state.distribution, loading: true } }));

        return DistributionSyncService.subscribeToReleases(
            currentOrganizationId,
            (releases) => {
                get().setReleases(releases);
            },
            (error) => {
                set((state) => ({
                    distribution: {
                        ...state.distribution,
                        loading: false,
                        error: error.message
                    }
                }));
            }
        );
    }
});
