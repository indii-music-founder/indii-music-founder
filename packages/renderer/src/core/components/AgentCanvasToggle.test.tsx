import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AgentCanvasToggle } from '@/core/components/AgentCanvasToggle';

describe('AgentCanvasToggle', () => {
    // ISSUE-1809: "Agent Canvas" was cut to "Agent Can…" in the sidebar's half-width cell.
    it('shows a short label in the sidebar and keeps the full name for assistive tech', () => {
        render(<AgentCanvasToggle variant="sidebar" />);

        const button = screen.getByTestId('agent-canvas-toggle-btn');
        expect(button).toHaveTextContent(/^Canvas$/);
        expect(button).toHaveAccessibleName('Agent Canvas');
    });

    it('keeps the full label in the header', () => {
        render(<AgentCanvasToggle variant="header" />);

        expect(screen.getByTestId('agent-canvas-toggle-btn')).toHaveTextContent(/^Agent Canvas$/);
    });
});
