import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import RoadManager from '@/modules/touring/RoadManager';
import { useTouring } from '@/modules/touring/hooks/useTouring';

const mocks = vi.hoisted(() => ({
    toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
    compileRouteDraft: vi.fn(),
    checkSchedule: vi.fn(),
    findPlaces: vi.fn(),
    confirmDialogCall: vi.fn(),
    tourMapProps: [] as Array<Record<string, unknown>>,
    logger: {
        error: vi.fn(),
        warn: vi.fn(),
        info: vi.fn(),
        debug: vi.fn(),
    },
}));

vi.mock('@/core/context/ToastContext', () => ({ useToast: () => mocks.toast }));
vi.mock('@/components/ui/ConfirmDialog', () => ({
    ConfirmDialog: {
        call: (...args: unknown[]) => mocks.confirmDialogCall(...args),
    },
}));
vi.mock('@/services/firebase', () => ({
    functions: {},
    auth: { currentUser: { uid: 'test-user' } },
    remoteConfig: { defaultConfig: {} },
    db: {},
    storage: {},
    app: {},
    messaging: {},
    appCheck: {},
    functionsWest1: { region: vi.fn(() => ({ httpsCallable: vi.fn() })) },
    getFirebaseAI: vi.fn(() => ({})),
}));
vi.mock('@/modules/touring/hooks/useTouring', () => ({ useTouring: vi.fn() }));
vi.mock('@/modules/touring/components/TourMap', () => ({
    TourMap: (props: Record<string, unknown>) => {
        mocks.tourMapProps.push(props);
        return <div data-testid="tour-map" />;
    },
}));
vi.mock('@/modules/touring/components/TourRouteOptimizer', () => ({
    TourRouteOptimizer: () => <div data-testid="tour-route-optimizer" />,
}));
vi.mock('@/utils/logger', () => ({ logger: mocks.logger }));
vi.mock('@/core/store', () => ({
    useStore: vi.fn((selector: (state: {
        pendingHandoffs: { touring: null };
        setModule: ReturnType<typeof vi.fn>;
        currentProjectId: string;
    }) => unknown) => selector({
        pendingHandoffs: { touring: null },
        setModule: vi.fn(),
        currentProjectId: 'test-project',
    })),
}));
vi.mock('firebase/functions', () => ({
    getFunctions: vi.fn(() => ({})),
    httpsCallable: (_functionsInstance: unknown, name: string) => {
        if (name === 'generateItinerary') return mocks.compileRouteDraft;
        if (name === 'checkLogistics') return mocks.checkSchedule;
        if (name === 'findPlaces') return mocks.findPlaces;
        throw new Error(`Unexpected callable: ${name}`);
    },
}));

type TouringHookResult = ReturnType<typeof useTouring>;

function setupTouringMock(overrides: Partial<TouringHookResult> = {}) {
    const defaults: TouringHookResult = {
        itineraries: [],
        currentItinerary: null,
        setCurrentItinerary: vi.fn(),
        saveItinerary: vi.fn().mockResolvedValue(undefined),
        updateItineraryStop: vi.fn().mockResolvedValue(undefined),
        deleteItinerary: vi.fn().mockResolvedValue(undefined),
        emergencyContacts: [],
        saveEmergencyContact: vi.fn().mockResolvedValue(undefined),
        deleteEmergencyContact: vi.fn().mockResolvedValue(undefined),
        loading: false,
    };
    vi.mocked(useTouring).mockReturnValue({ ...defaults, ...overrides });
}

function enterRoute() {
    fireEvent.change(screen.getByLabelText('Start Date'), { target: { value: '2023-10-01' } });
    fireEvent.change(screen.getByLabelText('End Date'), { target: { value: '2023-10-10' } });
    fireEvent.change(screen.getByLabelText('Route Waypoints'), { target: { value: 'New York' } });
    fireEvent.click(screen.getByLabelText('Add location'));
}

function getEnabledSaveDraftButton(): HTMLButtonElement {
    const button = screen.getAllByRole('button', { name: 'Save Route Draft' })
        .find(candidate => !candidate.hasAttribute('disabled'));
    expect(button).toBeDefined();
    return button as HTMLButtonElement;
}

describe('RoadManager', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.tourMapProps.length = 0;
        mocks.compileRouteDraft.mockResolvedValue({
            data: {
                status: 'route_draft',
                authority: 'user_inputs_only',
                stops: [{
                    date: '2023-10-01',
                    city: 'New York',
                    venue: '',
                    activity: 'Planning',
                    type: 'Planning',
                    notes: '',
                }],
                limitations: [
                    'Waypoints remain in the order entered by the user.',
                    'Road routing, distance, drive time, traffic, venue availability, and budget are not calculated.',
                ],
            },
        });
        mocks.checkSchedule.mockResolvedValue({
            data: {
                scope: 'schedule_only',
                hasConflicts: false,
                issues: [],
                suggestions: [],
                summary: 'No date-order or same-day multi-city conflicts were found within the limited check scope.',
                limitations: [
                    'This check covers date order and same-day multi-city conflicts only.',
                    'Road distance, drive time, traffic, venue availability, staffing, and operational feasibility are not verified.',
                ],
            },
        });
        mocks.findPlaces.mockResolvedValue({ data: { places: [] } });
        setupTouringMock();
    });

    it('renders route inputs', () => {
        render(<RoadManager />);
        expect(screen.getByText('Tour Parameters')).toBeInTheDocument();
        expect(screen.getByLabelText('Route Waypoints')).toBeInTheDocument();
        expect(screen.getByText('Route Map & Nearby Services')).toBeInTheDocument();
        expect(screen.getByText('Performance Setlist Drafts')).toBeInTheDocument();
        expect(screen.queryByText('Analytics & Streams')).not.toBeInTheDocument();
        expect(screen.queryByText('ONLINE')).not.toBeInTheDocument();
    });

    it('opens the real setlist-draft panel from the Insights production entrypoint', async () => {
        render(<RoadManager />);
        fireEvent.click(screen.getByText('Insights').closest('button') as HTMLButtonElement);

        expect(await screen.findByText('Performance Setlists')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Save Setlist Draft' })).toBeInTheDocument();
        expect(screen.getByText('Draft only — not filed with a PRO')).toBeInTheDocument();
        expect(screen.queryByText(/PRO Royalty Tracker|Estimated Royalties|Estimated Payout/)).not.toBeInTheDocument();
    });

    it('adds and removes locations', async () => {
        render(<RoadManager />);
        fireEvent.change(screen.getByLabelText('Route Waypoints'), { target: { value: 'New York' } });
        fireEvent.click(screen.getByLabelText('Add location'));
        fireEvent.click(screen.getByLabelText('Remove New York'));
        await waitFor(() => expect(screen.queryByLabelText('Remove New York')).not.toBeInTheDocument());
    });

    it('parses comma-separated waypoints while retaining state abbreviations', () => {
        render(<RoadManager />);
        fireEvent.change(screen.getByLabelText('Route Waypoints'), {
            target: { value: 'Austin, TX, Orlando, Knoxville' },
        });
        fireEvent.click(screen.getByLabelText('Add location'));
        expect(screen.getByText('Austin, TX')).toBeInTheDocument();
        expect(screen.getByText('Orlando')).toBeInTheDocument();
        expect(screen.getByText('Knoxville')).toBeInTheDocument();
    });

    it('persists only the honest route-draft contract', async () => {
        const saveItinerary = vi.fn().mockResolvedValue(undefined);
        setupTouringMock({ saveItinerary });
        render(<RoadManager />);
        enterRoute();
        fireEvent.click(getEnabledSaveDraftButton());

        await waitFor(() => expect(saveItinerary).toHaveBeenCalledWith({
            stops: [expect.objectContaining({
                city: 'New York',
                date: '2023-10-01',
                venue: '',
                activity: 'Planning',
                type: 'Planning',
                notes: '',
            })],
            totalDistance: 'Not calculated',
            tourName: 'Route draft 2023-10-01 - New York',
        }));
        expect(mocks.toast.success).toHaveBeenCalledWith('Route draft saved');
    });

    it('does not report success when persistence fails', async () => {
        setupTouringMock({ saveItinerary: vi.fn().mockRejectedValue(new Error('Firestore unavailable')) });
        render(<RoadManager />);
        enterRoute();
        fireEvent.click(getEnabledSaveDraftButton());

        await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith('Failed to save route draft'));
        expect(mocks.toast.success).not.toHaveBeenCalledWith('Route draft saved');
    });

    it('rejects a route response that changes submitted waypoints', async () => {
        const saveItinerary = vi.fn().mockResolvedValue(undefined);
        setupTouringMock({ saveItinerary });
        mocks.compileRouteDraft.mockResolvedValueOnce({ data: {
            status: 'route_draft',
            authority: 'user_inputs_only',
            stops: [{
                city: 'Boston', date: '2023-10-01', venue: '',
                activity: 'Planning', type: 'Planning', notes: '',
            }],
            limitations: ['No external facts were checked.'],
        } });
        render(<RoadManager />);
        enterRoute();
        fireEvent.click(getEnabledSaveDraftButton());

        await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith('Failed to save route draft'));
        expect(saveItinerary).not.toHaveBeenCalled();
    });

    it('presents a limited schedule check without a logistics-verification claim', async () => {
        setupTouringMock({ currentItinerary: {
            id: 'itinerary-1',
            userId: 'test-user',
            tourName: 'Test Tour',
            stops: [{
                id: 'stop-1', date: '2023-10-01', city: 'New York', venue: 'MSG',
                activity: 'Show', type: 'Show', notes: '', distance: 50,
            }],
            totalDistance: '50 miles',
        } });
        render(<RoadManager />);

        expect(screen.getByText('Route Draft')).toBeInTheDocument();
        expect(screen.getByText(/Checks date order and same-day multi-city conflicts only/)).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Check Schedule' }));

        await waitFor(() => expect(screen.getByText('Schedule Checked')).toBeInTheDocument());
        expect(screen.getByText(/operational feasibility are not verified/)).toBeInTheDocument();
        expect(screen.queryByText(/Logistics Verified/)).not.toBeInTheDocument();
    });

    it('updates a same-day stop by stable id instead of the first matching date', async () => {
        const setCurrentItinerary = vi.fn();
        const updateItineraryStop = vi.fn().mockResolvedValue(undefined);
        setupTouringMock({
            currentItinerary: {
                id: 'itinerary-123',
                userId: 'test-user',
                tourName: 'Test Tour',
                stops: [
                    { id: 'stop-1', date: '2023-10-01', city: 'Detroit', venue: 'Club A', activity: 'Travel', notes: '' },
                    { id: 'stop-2', date: '2023-10-01', city: 'Chicago', venue: 'Club B', activity: 'Show', notes: '' },
                ],
                totalDistance: '300 miles',
            },
            setCurrentItinerary,
            updateItineraryStop,
        });
        render(<RoadManager />);

        fireEvent.click(screen.getAllByText('Edit')[1]!);
        fireEvent.change(screen.getByLabelText('City'), { target: { value: 'Milwaukee' } });
        fireEvent.click(screen.getByText('Save Changes'));

        await waitFor(() => expect(updateItineraryStop).toHaveBeenCalledWith(
            1,
            expect.objectContaining({ id: 'stop-2', city: 'Milwaukee' }),
        ));
        expect(setCurrentItinerary).toHaveBeenCalledWith(expect.objectContaining({
            stops: [
                expect.objectContaining({ id: 'stop-1', city: 'Detroit' }),
                expect.objectContaining({ id: 'stop-2', city: 'Milwaukee' }),
            ],
        }));
    });

    it('reverts the optimistic day-sheet edit when persistence fails', async () => {
        const originalItinerary = {
            id: 'itinerary-123',
            userId: 'test-user',
            tourName: 'Test Tour',
            stops: [
                { id: 'stop-1', date: '2023-10-01', city: 'Detroit', venue: 'Club A', activity: 'Show', notes: '' },
            ],
            totalDistance: 'Not calculated',
        };
        const setCurrentItinerary = vi.fn();
        setupTouringMock({
            currentItinerary: originalItinerary,
            setCurrentItinerary,
            updateItineraryStop: vi.fn().mockRejectedValue(new Error('Firestore unavailable')),
        });
        render(<RoadManager />);

        fireEvent.click(screen.getByText('Edit'));
        fireEvent.change(screen.getByLabelText('City'), { target: { value: 'Chicago' } });
        fireEvent.click(screen.getByText('Save Changes'));

        await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith('Failed to update stop'));
        expect(setCurrentItinerary).toHaveBeenCalledTimes(2);
        expect(setCurrentItinerary).toHaveBeenNthCalledWith(1, expect.objectContaining({
            stops: [expect.objectContaining({ city: 'Chicago' })],
        }));
        expect(setCurrentItinerary).toHaveBeenNthCalledWith(2, originalItinerary);
        expect(mocks.toast.success).not.toHaveBeenCalledWith('Day sheet updated');
    });

    it('keeps the emergency-contact form open when persistence fails', async () => {
        const saveEmergencyContact = vi.fn().mockRejectedValue(new Error('Firestore unavailable'));
        setupTouringMock({ saveEmergencyContact });
        render(<RoadManager />);

        fireEvent.click(screen.getByRole('button', { name: 'Add' }));
        const form = screen.getByText('New Emergency Contact').closest('form');
        expect(form).not.toBeNull();
        const [nameInput, phoneInput] = within(form!).getAllByRole('textbox');
        fireEvent.change(nameInput!, { target: { value: 'Tour manager' } });
        fireEvent.change(phoneInput!, { target: { value: '555-0100' } });
        fireEvent.click(within(form!).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(saveEmergencyContact).toHaveBeenCalled());
        expect(screen.getByText('New Emergency Contact')).toBeInTheDocument();
    });

    const savedDraftItinerary = {
        id: 'itinerary-draft',
        userId: 'test-user',
        tourName: 'Route draft 2026-11-21 - Detroit, MI',
        stops: [
            { id: 'stop-1', date: '2026-11-21', city: 'Detroit, MI', venue: '', activity: 'Planning', type: 'Planning', notes: '' },
            { id: 'stop-2', date: '2026-11-24', city: 'Cleveland, OH', venue: '', activity: 'Planning', type: 'Planning', notes: '' },
        ],
        totalDistance: 'Not calculated',
    };

    it('seeds the waypoint editor from the saved route draft', () => {
        setupTouringMock({ currentItinerary: savedDraftItinerary });
        render(<RoadManager />);

        expect(screen.getByLabelText('Remove Detroit, MI')).toBeInTheDocument();
        expect(screen.getByLabelText('Remove Cleveland, OH')).toBeInTheDocument();
    });

    it('shows coordinate-based distance separately from road mileage and leaves missing legs unknown', () => {
        setupTouringMock({
            currentItinerary: {
                ...savedDraftItinerary,
                stops: [
                    { ...savedDraftItinerary.stops[0]!, coordinates: { lat: 42.3314, lng: -83.0458 } },
                    { ...savedDraftItinerary.stops[1]!, coordinates: { lat: 41.4993, lng: -81.6944 } },
                    { ...savedDraftItinerary.stops[1]!, id: 'stop-3', city: 'Erie, PA' },
                ],
            },
        });
        render(<RoadManager />);

        expect(screen.getByRole('columnheader', { name: 'Road Distance' })).toBeInTheDocument();
        expect(screen.getByRole('columnheader', { name: 'Straight Line to Next Stop' })).toBeInTheDocument();
        expect(screen.getByRole('cell', { name: '90 mi' })).toBeInTheDocument();
        expect(screen.getByRole('cell', { name: 'Coordinates unavailable' })).toBeInTheDocument();
        expect(screen.getAllByRole('cell', { name: 'Not checked' })).toHaveLength(3);
    });

    it('renders newly added waypoints on the map immediately instead of the stale saved stops', () => {
        setupTouringMock({ currentItinerary: savedDraftItinerary });
        render(<RoadManager />);

        fireEvent.change(screen.getByLabelText('Route Waypoints'), { target: { value: 'Toledo, OH' } });
        fireEvent.click(screen.getByLabelText('Add location'));

        expect(screen.getByLabelText('Remove Toledo, OH')).toBeInTheDocument();
        const lastMapProps = mocks.tourMapProps[mocks.tourMapProps.length - 1]!;
        expect(lastMapProps.locations).toEqual(['Detroit, MI', 'Cleveland, OH', 'Toledo, OH']);
    });

    it('deletes the saved route draft after explicit confirmation', async () => {
        const deleteItinerary = vi.fn().mockResolvedValue(undefined);
        mocks.confirmDialogCall.mockResolvedValue(true);
        setupTouringMock({ currentItinerary: savedDraftItinerary, deleteItinerary });
        render(<RoadManager />);

        fireEvent.click(screen.getByRole('button', { name: 'Delete Draft' }));

        await waitFor(() => expect(mocks.confirmDialogCall).toHaveBeenCalled());
        await waitFor(() => expect(deleteItinerary).toHaveBeenCalledWith('itinerary-draft'));
        await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith('Route draft deleted'));
    });

    it('keeps the route draft when confirmation is dismissed', async () => {
        const deleteItinerary = vi.fn().mockResolvedValue(undefined);
        mocks.confirmDialogCall.mockResolvedValue(false);
        setupTouringMock({ currentItinerary: savedDraftItinerary, deleteItinerary });
        render(<RoadManager />);

        fireEvent.click(screen.getByRole('button', { name: 'Delete Draft' }));

        await waitFor(() => expect(mocks.confirmDialogCall).toHaveBeenCalled());
        await waitFor(() => expect(mocks.toast.success).not.toHaveBeenCalled());
        expect(deleteItinerary).not.toHaveBeenCalled();
    });
});
