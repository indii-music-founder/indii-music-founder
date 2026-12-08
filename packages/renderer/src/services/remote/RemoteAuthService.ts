import { onAuthStateChanged, signInWithCustomToken } from 'firebase/auth';
import { auth } from '@/services/firebase';

export interface RemoteAuthUser {
    uid: string;
}

/**
 * Subscribes to Firebase auth readiness changes for mobile remote surfaces.
 */
export function subscribeRemoteAuthState(
    onChange: (user: RemoteAuthUser | null) => void,
): () => void {
    return onAuthStateChanged(auth, (user) => {
        onChange(user ? { uid: user.uid } : null);
    });
}

/**
 * Redeems a pairing handoff code with the backend and signs into the mobile remote session.
 */
export async function redeemRemoteHandoffCode(code: string): Promise<void> {
    const { endpointService } = await import('@/core/config/EndpointService');
    const redeemUrl = endpointService.getFunctionUrl('redeemHandoffCode');
    const response = await fetch(redeemUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
    });

    if (!response.ok) {
        throw new Error(await response.text());
    }

    const data = await response.json();
    if (!data.customToken) {
        throw new Error('No customToken returned');
    }

    await signInWithCustomToken(auth, data.customToken);
}
