import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    hasPasswordSignInProvider,
    reauthenticateCurrentUser,
} from '@/services/auth/ReauthenticationService';

const mocks = vi.hoisted(() => ({
    currentUser: null as null | {
        email?: string | null;
        providerData: Array<{ providerId: string }>;
        getIdToken: ReturnType<typeof vi.fn>;
    },
    reauthenticateWithCredential: vi.fn(),
    reauthenticateWithPopup: vi.fn(),
    emailCredential: vi.fn((email: string, password: string) => ({ email, password, providerId: 'password' })),
}));

vi.mock('@/services/firebase', () => ({
    get auth() {
        return { currentUser: mocks.currentUser };
    },
}));

vi.mock('firebase/auth', () => ({
    EmailAuthProvider: { credential: mocks.emailCredential },
    GoogleAuthProvider: vi.fn().mockImplementation(function GoogleProviderMock() {
        return { providerId: 'google.com' };
    }),
    reauthenticateWithCredential: mocks.reauthenticateWithCredential,
    reauthenticateWithPopup: mocks.reauthenticateWithPopup,
    browserPopupRedirectResolver: { resolver: 'popup' },
}));

describe('ReauthenticationService', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.currentUser = null;
    });

    it('detects password sign-in providers accurately', () => {
        expect(hasPasswordSignInProvider()).toBe(false);

        mocks.currentUser = {
            email: 'artist@example.com',
            providerData: [{ providerId: 'google.com' }],
            getIdToken: vi.fn(),
        };
        expect(hasPasswordSignInProvider()).toBe(false);

        mocks.currentUser.providerData.push({ providerId: 'password' });
        expect(hasPasswordSignInProvider()).toBe(true);
    });

    it('reauthenticates password users and forces token refresh', async () => {
        const getIdToken = vi.fn().mockResolvedValue('fresh-token');
        mocks.currentUser = {
            email: 'artist@example.com',
            providerData: [{ providerId: 'password' }],
            getIdToken,
        };
        mocks.reauthenticateWithCredential.mockResolvedValue(undefined);

        await reauthenticateCurrentUser('super-secret-pass');

        expect(mocks.emailCredential).toHaveBeenCalledWith('artist@example.com', 'super-secret-pass');
        expect(mocks.reauthenticateWithCredential).toHaveBeenCalledWith(
            mocks.currentUser,
            expect.objectContaining({ email: 'artist@example.com', providerId: 'password' }),
        );
        expect(getIdToken).toHaveBeenCalledWith(true);
    });

    it('reauthenticates Google users via popup and rejects missing password or unsupported providers', async () => {
        const getIdToken = vi.fn().mockResolvedValue('fresh-token');
        mocks.currentUser = {
            email: 'artist@example.com',
            providerData: [{ providerId: 'google.com' }],
            getIdToken,
        };
        mocks.reauthenticateWithPopup.mockResolvedValue(undefined);

        await reauthenticateCurrentUser();

        expect(mocks.reauthenticateWithPopup).toHaveBeenCalledTimes(1);
        expect(mocks.reauthenticateWithPopup).toHaveBeenCalledWith(expect.anything(), expect.anything(), { resolver: 'popup' });
        expect(getIdToken).toHaveBeenCalledWith(true);

        mocks.currentUser = {
            email: 'artist@example.com',
            providerData: [{ providerId: 'password' }],
            getIdToken,
        };
        await expect(reauthenticateCurrentUser('')).rejects.toThrow('Enter your password to reauthenticate.');

        mocks.currentUser = {
            email: 'artist@example.com',
            providerData: [{ providerId: 'phone' }],
            getIdToken,
        };
        await expect(reauthenticateCurrentUser()).rejects.toThrow(
            'This account must add a supported sign-in method before permanent deletion.',
        );
    });
});
