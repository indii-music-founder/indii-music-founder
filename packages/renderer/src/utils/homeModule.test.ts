import { describe, expect, it } from 'vitest';
import { homeModuleForNewProfile } from '@/utils/homeModule';

describe('homeModuleForNewProfile', () => {
    it('opens an account first created on a signing link or the collaborator page on its split sheets', () => {
        expect(homeModuleForNewProfile('/sign')).toBe('collaborations');
        expect(homeModuleForNewProfile('/sign/')).toBe('collaborations');
        expect(homeModuleForNewProfile('/collaborations')).toBe('collaborations');
    });

    it('keeps the studio for every other entry point', () => {
        expect(homeModuleForNewProfile('/')).toBeUndefined();
        expect(homeModuleForNewProfile('/dashboard')).toBeUndefined();
        expect(homeModuleForNewProfile('/signup')).toBeUndefined();
        expect(homeModuleForNewProfile('/legal/sign-in-help')).toBeUndefined();
    });
});
