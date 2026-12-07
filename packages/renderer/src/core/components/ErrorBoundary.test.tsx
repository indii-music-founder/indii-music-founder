import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '@/core/components/ErrorBoundary';

vi.mock('@/services/observability/SentryService', () => ({ captureException: vi.fn() }));

const ASSERTION = 'FIRESTORE (12.14.0) INTERNAL ASSERTION FAILED: Unexpected state (ID: b815)';

describe('ErrorBoundary Firestore assertion recovery', () => {
    beforeEach(() => {
        // React logs every caught render error; keep the test output readable.
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
    });
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('recovers silently from a one-off Firestore assertion', async () => {
        const renderOutcome = vi.fn<() => 'throw' | 'ok'>().mockReturnValueOnce('throw').mockReturnValue('ok');
        function FlakyOnce() {
            if (renderOutcome() === 'throw') throw new Error(ASSERTION);
            return <p>Feed ready</p>;
        }

        render(<ErrorBoundary><FlakyOnce /></ErrorBoundary>);

        expect(await screen.findByText('Feed ready')).toBeInTheDocument();
        expect(screen.queryByText('Something went wrong')).not.toBeInTheDocument();
    });

    it('stops remounting and shows the error screen when the assertion keeps coming back', async () => {
        const attempt = vi.fn((): never => {
            throw new Error(ASSERTION);
        });
        function AlwaysAsserts(): JSX.Element {
            return attempt();
        }

        render(<ErrorBoundary><AlwaysAsserts /></ErrorBoundary>);

        // The screen shows briefly during each silent retry, so check the settled state.
        await new Promise((resolve) => setTimeout(resolve, 100));
        const rendersAtScreen = attempt.mock.calls.length;
        expect(screen.getByText('Something went wrong')).toBeInTheDocument();
        // No further remounts once the screen is up.
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(attempt.mock.calls.length).toBe(rendersAtScreen);
        expect(screen.getByText('Something went wrong')).toBeInTheDocument();
        // Four attempts at most; React re-renders a throwing child a few times per attempt in development.
        expect(rendersAtScreen).toBeLessThan(40);
    });

    it('allows recovery again once the burst has passed', async () => {
        const now = vi.spyOn(Date, 'now');
        let attempts = 0;
        const renderOutcome = vi.fn((): 'throw' | 'ok' => {
            attempts += 1;
            if (attempts > 8) return 'ok';
            // Each attempt lands 4 s after the previous one, so no 10 s window holds four.
            now.mockReturnValue(1_000_000 + attempts * 4_000);
            return 'throw';
        });
        function AssertsSpreadOut() {
            if (renderOutcome() === 'throw') throw new Error(ASSERTION);
            return <p>Back</p>;
        }

        render(<ErrorBoundary><AssertsSpreadOut /></ErrorBoundary>);

        await waitFor(() => expect(screen.getByText('Back')).toBeInTheDocument());
    });
});
