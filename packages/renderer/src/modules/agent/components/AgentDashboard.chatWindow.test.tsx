import { fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { useStore } from '@/core/store';
import AgentDashboard from '@/modules/agent/components/AgentDashboard';

vi.mock('@/core/store', () => ({ useStore: vi.fn() }));
vi.mock('@/hooks/useMobile', () => ({ useMobile: () => ({ isAnyPhone: true }) }));
vi.mock('@/core/components/chat/ChatMessage', () => ({
    MessageItem: ({ msg }: { msg: { id: string; text: string } }) => <p data-testid="chat-message">{msg.text}</p>,
}));
vi.mock('@/core/components/command-bar/PromptArea', () => ({ PromptArea: () => null }));
vi.mock('@/modules/agent/components/SpecialistSelector', () => ({ SpecialistSelector: () => null }));
vi.mock('@/modules/agent/components/TaskTracker', () => ({ TaskTracker: () => null }));
vi.mock('@/modules/agent/components/AgentLoopMonitor', () => ({ AgentLoopMonitor: () => null }));
vi.mock('@/modules/agent/components/ScoutMapVisualization', () => ({ ScoutMapVisualization: () => null }));
vi.mock('@/modules/agent/components/ScoutControls', () => ({ ScoutControls: () => null }));
vi.mock('@/modules/agent/store/AgentStore', () => ({
    useAgentStore: () => ({ venues: [], isScanning: false, setScanning: vi.fn(), addVenue: vi.fn() }),
}));
vi.mock('@/core/context/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const history = Array.from({ length: 1000 }, (_, i) => ({ id: `m${i}`, role: i % 2 ? 'model' : 'user', text: `message ${i}`, timestamp: i }));

const state: { agentHistory: typeof history } = { agentHistory: history };

describe('AgentDashboard on a phone (ISSUE-1813, ISSUE-1814)', () => {
    beforeAll(() => {
        Element.prototype.scrollIntoView = vi.fn();
        vi.mocked(useStore).mockImplementation(((selector: (s: typeof state) => unknown) => selector(state)) as never);
    });

    const openChat = () => {
        render(<AgentDashboard />);
        fireEvent.click(screen.getByRole('button', { name: 'agent.tabs.chat' }));
    };

    it('opens on The Scout on phones (ISSUE-1813)', () => {
        render(<AgentDashboard />);

        expect(screen.getByTestId('agent-content-scout')).toBeInTheDocument();
    });

    it('renders only the newest messages of a long history', () => {
        openChat();

        const rendered = screen.getAllByTestId('chat-message');
        expect(rendered).toHaveLength(40);
        expect(rendered.at(-1)).toHaveTextContent('message 999');
        expect(rendered[0]).toHaveTextContent('message 960');
    });

    it('loads older messages on request', () => {
        openChat();

        fireEvent.click(screen.getByRole('button', { name: 'Show earlier messages (960 remaining)' }));

        expect(screen.getAllByTestId('chat-message')).toHaveLength(80);
        expect(screen.getByRole('button', { name: 'Show earlier messages (920 remaining)' })).toBeInTheDocument();
    });

    it('keeps following the last message while its reply streams', () => {
        const { rerender } = render(<AgentDashboard />);
        fireEvent.click(screen.getByRole('button', { name: 'agent.tabs.chat' }));
        const scroll = vi.mocked(Element.prototype.scrollIntoView);
        scroll.mockClear();

        // Streaming replaces the last message's text; the count stays the same.
        state.agentHistory = [...history.slice(0, -1), { ...history[999], text: 'message 999 and more' }];
        rerender(<AgentDashboard />);

        expect(scroll).toHaveBeenCalledTimes(1);
        state.agentHistory = history;
    });
});
