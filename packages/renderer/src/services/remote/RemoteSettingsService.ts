import { doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from '@/services/firebase';
import type { RemoteSleepSettings } from '@/hooks/useAutoSleep';

/**
 * Subscribes to synced mobile remote sleep settings for the authenticated user.
 */
export function subscribeRemoteSleepSettings(
    onSettingsData: (data: { sleepEnabled?: unknown; autoSleepMinutes?: unknown } | undefined) => void,
    onError: (error: unknown) => void,
): () => void {
    const uid = auth.currentUser?.uid;
    if (!uid) {
        return () => undefined;
    }

    const settingsRef = doc(db, 'users', uid, 'settings', 'remoteSettings');
    return onSnapshot(
        settingsRef,
        (snap) => {
            onSettingsData(snap.data());
        },
        (error) => {
            onError(error);
        },
    );
}

/**
 * Persists mobile remote sleep settings to Firestore for the authenticated user.
 */
export async function saveRemoteSleepSettings(settings: RemoteSleepSettings): Promise<void> {
    const uid = auth.currentUser?.uid;
    if (!uid) return;

    await setDoc(
        doc(db, 'users', uid, 'settings', 'remoteSettings'),
        { ...settings, updatedAt: serverTimestamp() },
        { merge: true },
    );
}
