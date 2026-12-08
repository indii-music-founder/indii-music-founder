import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '@/core/store';
import { MobileTabBar } from '@/core/components/MobileTabBar';

vi.mock('@/core/store', () => ({ useStore: Object.assign(vi.fn(), { setState: vi.fn() }) }));
vi.mock('@/hooks/useMobile', () => ({ useMobile: () => ({ isAnyPhone: true }) }));
vi.mock('@/modules/capture/QuickCapture', () => ({ QuickCapture: () => null }));
vi.mock('@/core/context/OrganizationAccessContext', () => ({ useOrganizationAccess: () => ({ canAccessModule: () => true }) }));
vi.mock('@/config/featureFlags', () => ({ useGatedModules: () => new Set() }));
vi.mock('@/lib/mobile', () => ({ haptic: vi.fn() }));

const state = { currentModule: 'dashboard', setModule: vi.fn(), isAgentOpen: false, toggleAgentWindow: vi.fn() };

describe('MobileTabBar (ISSUE-1813)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(useStore).mockImplementation(((selector: (s: typeof state) => unknown) => selector(state)) as never);
    });

    it('opens the chat overlay from the Chat tab instead of the Booking Agent module', () => {
        render(<MobileTabBar />);

        fireEvent.click(screen.getByRole('tab', { name: 'Chat' }));

        expect(state.toggleAgentWindow).toHaveBeenCalledTimes(1);
        expect(state.setModule).not.toHaveBeenCalled();
    });

    it('still opens the Booking Agent from the More drawer', () => {
        render(<MobileTabBar />);

        fireEvent.click(screen.getByRole('tab', { name: 'More' }));
        fireEvent.click(screen.getByRole('button', { name: /Booking Agent/ }));

        expect(state.setModule).toHaveBeenCalledWith('agent');
    });

    it('closes the chat overlay before opening the More drawer', () => {
        state.isAgentOpen = true;
        render(<MobileTabBar />);

        fireEvent.click(screen.getByRole('tab', { name: 'More' }));

        expect(useStore.setState).toHaveBeenCalledWith({ isAgentOpen: false });
        expect(screen.getByRole('dialog')).toBeInTheDocument();
        state.isAgentOpen = false;
    });
});
