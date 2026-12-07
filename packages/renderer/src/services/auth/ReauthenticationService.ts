import {
    browserPopupRedirectResolver,
    EmailAuthProvider,
    GoogleAuthProvider,
    reauthenticateWithCredential,
    reauthenticateWithPopup,
} from 'firebase/auth';
import { auth } from '@/services/firebase';

/**
 * Checks whether the currently signed-in user has a password authentication provider linked.
 */
export function hasPasswordSignInProvider(): boolean {
    const user = auth.currentUser;
    if (!user) return false;
    return user.providerData.some((provider) => provider.providerId === 'password');
}

/**
 * Reauthenticates the active user with their password or Google OAuth provider
 * and refreshes their ID token before performing destructive account/trash operations.
 */
export async function reauthenticateCurrentUser(password?: string): Promise<void> {
    const user = auth.currentUser;
    if (!user) {
        throw new Error('Sign in before permanently deleting Trash items.');
    }

    const providerIds = new Set(user.providerData.map((provider) => provider.providerId));
    if (providerIds.has('password')) {
        if (!user.email || !password) {
            throw new Error('Enter your password to reauthenticate.');
        }
        await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
    } else if (providerIds.has('google.com')) {
        await reauthenticateWithPopup(user, new GoogleAuthProvider(), browserPopupRedirectResolver);
    } else {
        throw new Error('This account must add a supported sign-in method before permanent deletion.');
    }

    await user.getIdToken(true);
}
