import { describe, expect, it } from 'vitest';
import { authContextNotice } from '@/core/components/auth/authContextNotice';

describe('authContextNotice', () => {
    it('explains the sign-in form to someone following a signing link or returning to their split sheets', () => {
        expect(authContextNotice('/sign', `#t=${'a'.repeat(43)}`)).toMatch(/sent a split sheet to sign/);
        expect(authContextNotice('/collaborations', '')).toMatch(/split sheets you signed/);
    });
    it('says nothing anywhere else, or for a signing page without a code', () => {
        expect(authContextNotice('/', '')).toBeNull();
        expect(authContextNotice('/sign', '')).toBeNull();
        expect(authContextNotice('/signup', '#t=x')).toBeNull();
    });
});
