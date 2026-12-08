import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/agent/AgentService', () => ({ AgentService: vi.fn() }));

import { ImageAnnotator } from '@/core/components/chat/annotator/ImageAnnotator';

const IMAGE_SIZE = 400;

function mouse(target: Element, type: string, x: number, y: number) {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y }));
}

describe('ImageAnnotator drawing', () => {
    beforeEach(() => {
        // jsdom loads no images: report a loaded 400x400 image so the drawing canvas renders.
        vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true);
        vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(IMAGE_SIZE);
        vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(IMAGE_SIZE);
        vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue(
            DOMRect.fromRect({ x: 0, y: 0, width: IMAGE_SIZE, height: IMAGE_SIZE }),
        );
    });
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('keeps a circle drawn faster than React re-renders between the mouse events', () => {
        render(<ImageAnnotator imageUrl="data:image/png;base64,AA==" imageId="img-1" originalMessageId="msg-1" agentId="creative" />);
        const surface = screen.getByAltText('Annotation target').parentElement!;
        const redPrompt = screen.getByPlaceholderText('Draw red circles to enable');
        expect(redPrompt).toBeDisabled();

        // A loaded machine can deliver the whole drag before React renders in between:
        // the mouse-up must still see the circle the mouse-down and mouse-moves drew.
        act(() => {
            mouse(surface, 'mousedown', 100, 200);
            mouse(surface, 'mousemove', 160, 200);
            mouse(surface, 'mousemove', 220, 200);
            mouse(surface, 'mouseup', 220, 200);
        });

        expect(screen.getByPlaceholderText('Prompt for red regions...')).toBeEnabled();
    });

    it('drops a click that draws no real circle', () => {
        render(<ImageAnnotator imageUrl="data:image/png;base64,AA==" imageId="img-1" originalMessageId="msg-1" agentId="creative" />);
        const surface = screen.getByAltText('Annotation target').parentElement!;

        act(() => {
            mouse(surface, 'mousedown', 100, 200);
            mouse(surface, 'mousemove', 102, 200);
            mouse(surface, 'mouseup', 102, 200);
        });

        expect(screen.getByPlaceholderText('Draw red circles to enable')).toBeDisabled();
    });
});
