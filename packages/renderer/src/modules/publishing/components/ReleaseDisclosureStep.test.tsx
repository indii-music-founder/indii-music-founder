import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ReleaseDisclosureStep } from '@/modules/publishing/components/ReleaseDisclosureStep';

describe('release declaration selection', () => {
    it('starts unanswered and records an explicit human-made choice', () => {
        const update = vi.fn();
        render(<ReleaseDisclosureStep metadata={{}} updateMetadata={update} />);
        for (const radio of screen.getAllByRole('radio')) expect(radio).not.toBeChecked();
        fireEvent.click(screen.getByRole('radio', { name: /People made/ }));
        expect(update).toHaveBeenCalledWith({ aiGeneratedContent: { isFullyAIGenerated: false, isPartiallyAIGenerated: false } });
    });
    it('records partially generated without contradictory flags', () => {
        const update = vi.fn();
        render(<ReleaseDisclosureStep metadata={{}} updateMetadata={update} />);
        fireEvent.click(screen.getByRole('radio', { name: /Partially/ }));
        expect(update).toHaveBeenCalledWith({ aiGeneratedContent: { isFullyAIGenerated: false, isPartiallyAIGenerated: true } });
    });

    it('updates human contribution without changing the chosen declaration', () => {
        const update = vi.fn();
        const declaration = { isFullyAIGenerated: false, isPartiallyAIGenerated: true, aiToolsUsed: ['Tool A'] };
        render(<ReleaseDisclosureStep metadata={{ aiGeneratedContent: declaration }} updateMetadata={update} />);

        fireEvent.change(screen.getByRole('textbox', { name: /Human Contribution/ }), {
            target: { value: 'Performed and mixed the vocals.' },
        });

        expect(update).toHaveBeenCalledWith({
            aiGeneratedContent: { ...declaration, humanContribution: 'Performed and mixed the vocals.' },
        });
    });
});
