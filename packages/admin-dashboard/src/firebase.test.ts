import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  initializeApp: vi.fn(() => ({ name: 'admin' })),
  initializeAppCheck: vi.fn(),
  ReCaptchaEnterpriseProvider: vi.fn(),
}));
vi.mock('firebase/app', () => ({ initializeApp: mocks.initializeApp }));
vi.mock('firebase/app-check', () => ({
  initializeAppCheck: mocks.initializeAppCheck,
  ReCaptchaEnterpriseProvider: mocks.ReCaptchaEnterpriseProvider,
}));
vi.mock('firebase/auth', () => ({ getAuth: vi.fn(() => ({})) }));
vi.mock('firebase/functions', () => ({ getFunctions: vi.fn(() => ({})) }));

async function loadWithAppCheckKey(key: string) {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubEnv('VITE_FIREBASE_API_KEY', 'test-api-key');
  vi.stubEnv('VITE_FIREBASE_PROJECT_ID', 'test-project');
  vi.stubEnv('VITE_FIREBASE_APP_CHECK_KEY', key);
  await import('./firebase');
}

describe('admin dashboard Firebase setup', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it('starts App Check with the reCAPTCHA Enterprise key, so enforced admin callables accept the dashboard', async () => {
    await loadWithAppCheckKey('site-key');
    expect(mocks.ReCaptchaEnterpriseProvider).toHaveBeenCalledWith('site-key');
    expect(mocks.initializeAppCheck).toHaveBeenCalledWith({ name: 'admin' }, expect.objectContaining({ isTokenAutoRefreshEnabled: true }));
  });

  it('warns and skips App Check when no key is configured', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await loadWithAppCheckKey('');
    expect(mocks.initializeAppCheck).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('VITE_FIREBASE_APP_CHECK_KEY'));
  });
});
