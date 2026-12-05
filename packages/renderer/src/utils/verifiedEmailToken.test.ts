import { afterEach, describe, expect, it, vi } from 'vitest';
import { mayHaveStaleVerificationClaim, refreshTokenIfEmailNewlyVerified } from '@/utils/verifiedEmailToken';

const account = (emailVerifiedClaim: unknown, overrides: Record<string, unknown> = {}) => ({
    email: 'artist@example.com',
    emailVerified: true,
    getIdTokenResult: vi.fn().mockResolvedValue({ claims: { email_verified: emailVerifiedClaim } }),
    getIdToken: vi.fn().mockResolvedValue('fresh-token'),
    ...overrides,
});

afterEach(() => vi.useRealTimers());

describe('verified email token', () => {
    it('only considers verified accounts with an address', () => {
        expect(mayHaveStaleVerificationClaim(account(false))).toBe(true);
        expect(mayHaveStaleVerificationClaim(account(false, { emailVerified: false }))).toBe(false);
        expect(mayHaveStaleVerificationClaim(account(false, { email: null }))).toBe(false);
        expect(mayHaveStaleVerificationClaim({ email: 'a@b.c', emailVerified: true })).toBe(false);
    });

    it('refreshes the token once when the account is verified but the token is not', async () => {
        const user = account(false);
        expect(await refreshTokenIfEmailNewlyVerified(user)).toBe(true);
        expect(user.getIdToken).toHaveBeenCalledWith(true);
    });

    it('leaves a token that already says verified, and an unverified account, alone', async () => {
        const verified = account(true);
        expect(await refreshTokenIfEmailNewlyVerified(verified)).toBe(false);
        expect(verified.getIdToken).not.toHaveBeenCalled();

        const unverified = account(false, { emailVerified: false });
        expect(await refreshTokenIfEmailNewlyVerified(unverified)).toBe(false);
        expect(unverified.getIdTokenResult).not.toHaveBeenCalled();
    });

    it('never rejects: a failed refresh keeps the current token', async () => {
        const user = account(false, { getIdToken: vi.fn().mockRejectedValue(new Error('network')) });
        await expect(refreshTokenIfEmailNewlyVerified(user)).resolves.toBe(false);
    });

    it('gives up after the timeout so sign-in is never held', async () => {
        vi.useFakeTimers();
        const user = account(false, { getIdToken: vi.fn(() => new Promise(() => {})) });
        const result = refreshTokenIfEmailNewlyVerified(user, 1_000);
        await vi.advanceTimersByTimeAsync(1_000);
        await expect(result).resolves.toBe(false);
    });
});
