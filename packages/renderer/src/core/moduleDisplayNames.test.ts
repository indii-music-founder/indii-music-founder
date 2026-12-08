import { describe, expect, it } from 'vitest';
import { MODULE_DISPLAY_NAMES, MODULE_IDS } from '@/core/constants';

describe('MODULE_DISPLAY_NAMES', () => {
    // ISSUE-1805: /notes, /desktop and /video-popout showed their raw id as the page heading.
    it.each(MODULE_IDS)('gives %s a written name, not its id', (id) => {
        const name = MODULE_DISPLAY_NAMES[id];
        expect(name?.trim()).toBeTruthy();
        expect(name).not.toBe(id);
    });
});
