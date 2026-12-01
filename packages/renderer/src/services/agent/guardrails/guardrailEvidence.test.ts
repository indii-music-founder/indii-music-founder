import { describe, expect, it } from 'vitest';
import { buildGuardrailState } from '@/services/agent/guardrails/guardrailEvidence';

describe('guardrail request evidence (pure projection)', () => {
  it('gives the judge the current literal-response request alongside READY', () => {
    const userRequest = 'Conductor only: reply READY. Do not call tools or change records.';
    const state = buildGuardrailState({ text: 'READY', userRequest });

    expect(state.user_request).toBe(userRequest);
    expect(state.response.text).toBe('READY');
    expect(state.response.tool_results).toEqual([]);
  });

  it('preserves a readiness question instead of treating every READY as an acknowledgement', () => {
    const state = buildGuardrailState({ text: 'READY', userRequest: 'Is every department verified and production-ready?' });

    expect(state.user_request).toBe('Is every department verified and production-ready?');
    expect(state.response.tool_calls).toBe('none');
    expect(state.response.tool_results).toEqual([]);
  });

  it('does not manufacture a request when the caller has none', () => {
    expect(buildGuardrailState({ text: 'READY' }).user_request).toBeNull();
  });

  it('bounds the request without mutating the input or adding verification evidence', () => {
    const input = { text: 'All systems passed verification.', userRequest: 'x'.repeat(5000), tool_calls: [{ name: 'audit' }] };
    const state = buildGuardrailState(input);

    expect(state.user_request).toHaveLength(4000);
    expect(input.userRequest).toHaveLength(5000);
    expect(state.response.tool_results).toEqual([{ name: 'audit', reportedSuccess: null }]);
  });
});
