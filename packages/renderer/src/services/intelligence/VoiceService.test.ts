import { afterEach, describe, expect, it, vi } from 'vitest';
import { VoiceService } from '@/services/intelligence/VoiceService';

describe('VoiceService speech output', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('stops speech in a browser, where Node\'s `global` does not exist', () => {
        const cancel = vi.fn();
        vi.stubGlobal('speechSynthesis', { cancel, getVoices: () => [], speak: vi.fn() });
        // A browser has `window` and `globalThis` but no `global`. Tests run on
        // Node, where it does exist, so take it away for this call.
        vi.stubGlobal('global', undefined);

        const service = new VoiceService();

        expect(() => service.stopSpeaking()).not.toThrow();
        expect(cancel).toHaveBeenCalledTimes(1);
    });
});
