import { useEffect } from 'react';
import { markFirstScreenShown } from '@/core/startup/firstScreen';

/**
 * Reports the first screen. Render it beside the screen's own content, inside
 * the same Suspense boundary: its effect only runs once that content has been
 * committed, and it waits one frame so the content is painted.
 */
export function FirstScreenMarker(): null {
    useEffect(() => {
        if (typeof requestAnimationFrame !== 'function') {
            markFirstScreenShown();
            return;
        }
        const frame = requestAnimationFrame(() => markFirstScreenShown());
        return () => cancelAnimationFrame(frame);
    }, []);
    return null;
}
