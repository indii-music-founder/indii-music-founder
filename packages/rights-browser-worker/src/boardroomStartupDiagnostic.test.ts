import { describe, expect, it } from 'vitest';
import { boardroomStartupDiagnostic } from './boardroomStartupDiagnostic.js';

describe('startup diagnostics (pure redaction contract)', () => {
  it('records the phase and elapsed time without an error payload', () => {
    expect(boardroomStartupDiagnostic('verify_sign_in', 12.4)).toEqual({
      severity: 'INFO', message: 'Boardroom browser startup', phase: 'verify_sign_in', elapsedMs: 12,
    });
  });

  it('classifies a namespace failure without retaining Chromium output', () => {
    const output = boardroomStartupDiagnostic('launch_browser', 25,
      new Error('Failed to move to new namespace: Operation not permitted; private process details'));
    expect(output.reason).toBe('chromium_sandbox_unavailable');
    expect(JSON.stringify(output)).not.toContain('private process details');
  });

  it('retains only recognized Firebase error codes', () => {
    expect(boardroomStartupDiagnostic('verify_sign_in', 1, { code: 'auth/user-disabled', token: 'private-value' }).reason)
      .toBe('auth/user-disabled');
    const output = boardroomStartupDiagnostic('verify_sign_in', 1, { code: 'private-value', token: 'private-value' });
    expect(output.reason).toBe('startup_failed');
    expect(JSON.stringify(output)).not.toContain('private-value');
  });

  it('classifies timeouts without retaining request addresses', () => {
    const error = new Error('Request to https://private.example/secret timed out');
    error.name = 'TimeoutError';
    const output = boardroomStartupDiagnostic('navigate', 1000, error);
    expect(output.reason).toBe('timeout');
    expect(JSON.stringify(output)).not.toContain('private.example');
  });
});
