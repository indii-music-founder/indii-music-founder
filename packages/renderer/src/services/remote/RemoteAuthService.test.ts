import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    redeemRemoteHandoffCode,
    subscribeRemoteAuthState,
} from '@/services/remote/RemoteAuthService';

const mocks = vi.hoisted(() => ({
    onAuthStateChanged: vi.fn(),
    signInWithCustomToken: vi.fn(),
}));

vi.mock('@/services/firebase', () => ({
    auth: { app: 'mock-auth' },
}));

vi.mock('firebase/auth', () => ({
    onAuthStateChanged: mocks.onAuthStateChanged,
    signInWithCustomToken: mocks.signInWithCustomToken,
}));

vi.mock('@/core/config/EndpointService', () => ({
    endpointService: {
        getFunctionUrl: vi.fn((name: string) => `https://functions.example.test/${name}`),
    },
}));

describe('RemoteAuthService', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('projects Firebase auth user changes to RemoteAuthUser or null', () => {
        const unsub = vi.fn();
        mocks.onAuthStateChanged.mockReturnValue(unsub);
        const onChange = vi.fn();

        const stop = subscribeRemoteAuthState(onChange);
        expect(stop).toBe(unsub);

        const [, cb] = mocks.onAuthStateChanged.mock.calls[0]!;
        cb({ uid: 'artist-42', email: 'artist@example.com' });
        expect(onChange).toHaveBeenCalledWith({ uid: 'artist-42' });

        cb(null);
        expect(onChange).toHaveBeenLastCalledWith(null);
    });

    it('redeems a pairing handoff code and signs in with the returned customToken', async () => {
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ customToken: 'token-abc' }),
        });
        vi.stubGlobal('fetch', fetchMock);
        mocks.signInWithCustomToken.mockResolvedValue(undefined);

        await redeemRemoteHandoffCode('a'.repeat(64));

        expect(fetchMock).toHaveBeenCalledWith(
            'https://functions.example.test/redeemHandoffCode',
            expect.objectContaining({
                method: 'POST',
                body: JSON.stringify({ code: 'a'.repeat(64) }),
            }),
        );
        expect(mocks.signInWithCustomToken).toHaveBeenCalledWith({ app: 'mock-auth' }, 'token-abc');
    });

    it('throws when redeemHandoffCode fails or omits customToken', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
            ok: false,
            text: async () => 'Expired handoff code',
        }));
        await expect(redeemRemoteHandoffCode('b'.repeat(64))).rejects.toThrow('Expired handoff code');

        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({}),
        }));
        await expect(redeemRemoteHandoffCode('c'.repeat(64))).rejects.toThrow('No customToken returned');
    });
});
