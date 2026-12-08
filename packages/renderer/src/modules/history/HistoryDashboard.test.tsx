import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useStore } from '@/core/store';
import HistoryDashboard from '@/modules/history/HistoryDashboard';

vi.mock('@/core/store', () => ({ useStore: vi.fn() }));

const sessions = Object.fromEntries(
    Array.from({ length: 3 }, (_, i) => [`s${i}`, { id: `s${i}`, title: `Tour plan ${i}`, updatedAt: 1_700_000_000_000 + i, messages: [] }]),
);

describe('HistoryDashboard', () => {
    // ISSUE-1802: 50 of 103 buttons on History & Vault had no accessible name.
    it('names every button, including the per-session delete icons', () => {
        const state = { sessions, activeSessionId: null, setActiveSession: vi.fn(), deleteSession: vi.fn(), updateSessionTitle: vi.fn(), fileNodes: [] };
        vi.mocked(useStore).mockImplementation(((selector: (s: typeof state) => unknown) => selector(state)) as never);

        render(<HistoryDashboard />);

        const buttons = screen.getAllByRole('button');
        const unnamed = buttons.filter((button) => !button.textContent?.trim() && !button.getAttribute('aria-label'));
        expect(unnamed).toEqual([]);
        expect(screen.getByRole('button', { name: 'Delete session Tour plan 1' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Resume session Tour plan 1' })).toBeInTheDocument();
    });
});
