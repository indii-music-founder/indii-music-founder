export type BoardroomStartupPhase = 'await_open' | 'verify_sign_in' | 'launch_browser' | 'navigate' | 'first_frame' | 'ready';

const authCodes = new Set(['auth/insufficient-permission', 'auth/id-token-expired', 'auth/id-token-revoked',
  'auth/user-disabled', 'auth/user-not-found', 'auth/invalid-id-token', 'auth/internal-error']);

/** Log only fixed categories: browser errors can contain URLs and authentication errors can contain tokens. */
export function boardroomStartupDiagnostic(phase: BoardroomStartupPhase, elapsedMs: number, error?: unknown) {
  let reason: string | undefined;
  if (error !== undefined) {
    const message = error instanceof Error ? error.message : '';
    const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
    reason = typeof code === 'string' && authCodes.has(code) ? code
      : /No usable sandbox|Failed to move to new namespace|Operation not permitted|Running as root without/i.test(message)
        ? 'chromium_sandbox_unavailable'
        : /Executable doesn.t exist|spawn .* ENOENT/i.test(message) ? 'chromium_executable_missing'
          : error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'startup_failed';
  }
  return { severity: error === undefined ? 'INFO' : 'ERROR', message: 'Boardroom browser startup',
    phase, elapsedMs: Math.max(0, Math.round(elapsedMs)), ...(reason ? { reason } : {}) };
}
