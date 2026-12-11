import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  signInWithEmailAndPassword: vi.fn(),
  createUserWithEmailAndPassword: vi.fn(),
  signOut: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
}));

vi.mock('firebase/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('firebase/auth')>();
  return {
    ...actual,
    signInWithEmailAndPassword: mocks.signInWithEmailAndPassword,
    createUserWithEmailAndPassword: mocks.createUserWithEmailAndPassword,
    signOut: mocks.signOut,
    sendPasswordResetEmail: mocks.sendPasswordResetEmail,
  };
});

vi.mock('./firebase', () => ({
  auth: undefined,
  db: undefined,
}));

import { getStudioUrl, logOut, resetPassword, signInWithEmail, signUpWithEmail } from './auth';

describe('landing authentication fail-closed behavior', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ['sign in', () => signInWithEmail('artist@example.com', 'password')],
    ['sign up', () => signUpWithEmail('artist@example.com', 'password', 'Artist')],
    ['sign out', () => logOut()],
    ['reset password', () => resetPassword('artist@example.com')],
  ])('does not fabricate success for %s when Firebase is unavailable', async (_label, action) => {
    await expect(action()).rejects.toThrow('Firebase Auth not initialized');
  });

  it('never calls Firebase Auth operations when initialization failed', async () => {
    await Promise.allSettled([
      signInWithEmail('artist@example.com', 'password'),
      signUpWithEmail('artist@example.com', 'password', 'Artist'),
      logOut(),
      resetPassword('artist@example.com'),
    ]);

    expect(mocks.signInWithEmailAndPassword).not.toHaveBeenCalled();
    expect(mocks.createUserWithEmailAndPassword).not.toHaveBeenCalled();
    expect(mocks.signOut).not.toHaveBeenCalled();
    expect(mocks.sendPasswordResetEmail).not.toHaveBeenCalled();
  });
});

describe('getStudioUrl', () => {
  it('carries a paid plan choice to Studio so checkout can open there', () => {
    window.history.replaceState(null, '', '/signup?plan=build&billing=annual&utm_source=ig');
    const url = new URL(getStudioUrl());
    expect(url.searchParams.get('plan')).toBe('build');
    expect(url.searchParams.get('billing')).toBe('annual');
    expect(url.searchParams.get('utm_source')).toBe('ig');
    window.history.replaceState(null, '', '/');
  });

  it('drops a plan that cannot be bought', () => {
    window.history.replaceState(null, '', '/signup?plan=founder');
    expect(new URL(getStudioUrl()).searchParams.has('plan')).toBe(false);
    window.history.replaceState(null, '', '/');
  });
});
