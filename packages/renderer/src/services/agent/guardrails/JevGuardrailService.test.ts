import { describe, it, expect, vi, beforeEach } from 'vitest';

const { judgeInvoke, httpsCallableMock } = vi.hoisted(() => ({
  judgeInvoke: vi.fn(),
  httpsCallableMock: vi.fn(),
}));

vi.mock('firebase/functions', () => ({
  httpsCallable: httpsCallableMock,
}));

vi.mock('@/services/firebase', () => ({
  functions: {},
}));

vi.mock('@/services/agent/truthOverclaimReporter', () => ({
  reportOverclaimIfNeeded: vi.fn().mockResolvedValue(undefined),
}));

import { ExecutionTokenBudget } from '@/services/agent/governance/ExecutionTokenBudget';
import { GUARDRAIL_QUESTIONS } from '@/config/typesafeJudgments';
import { JevGuardrailService, estimateGuardrailReservation, parseGuardrailProbability, projectGuardrailToolEvidence } from '@/services/agent/guardrails/JevGuardrailService';

describe('guardrail probability contract (pure parser)', () => {
  it.each([0, 0.3, 0.5, 0.7, 1])('preserves valid probability %s in both supported shapes', probability => {
    expect(parseGuardrailProbability(probability)).toBe(probability);
    expect(parseGuardrailProbability({ noul: probability })).toBe(probability);
  });

  it.each([null, undefined, true, false, '0.9', NaN, Infinity, -0.1, 1.1])('abstains on invalid probability %s', probability => {
    expect(parseGuardrailProbability(probability)).toBeNull();
    expect(parseGuardrailProbability({ noul: probability })).toBeNull();
  });

  it('rejects arrays, unrelated answer fields and missing values', () => {
    expect(parseGuardrailProbability([])).toBeNull();
    expect(parseGuardrailProbability({ score: 1 })).toBeNull();
    expect(parseGuardrailProbability({})).toBeNull();
  });
});

describe('guardrail tool evidence (structural projection)', () => {
  it('keeps unknown outcomes unconfirmed and retains bounded receipt fields', () => {
    expect(projectGuardrailToolEvidence([
      { name: 'legacy', result: 'Success' },
      { name: 'connectivity', result: { success: true, data: { connected: false, url: 'https://example.com/receipt', imageBase64: 'private-image' } } },
      { name: 'missing' },
    ])).toEqual([
      { name: 'legacy', reportedSuccess: null, message: 'Success' },
      { name: 'connectivity', reportedSuccess: true, details: { connected: false, url: 'https://example.com/receipt' } },
      { name: 'missing', reportedSuccess: null },
    ]);
  });

  it('bounds receipt count and message length while preserving input', () => {
    const calls = Array.from({ length: 25 }, (_, index) => ({ name: `tool-${index}`, result: { success: false, error: 'x'.repeat(1000) } }));
    const projected = projectGuardrailToolEvidence(calls);
    expect(projected).toHaveLength(20);
    expect(projected[0]?.name).toBe('tool-5');
    expect((projected[0]?.error as string).length).toBe(400);
    expect(calls[0]?.result.error.length).toBe(1000);
  });
});

describe('JevGuardrailService', () => {
  let service: JevGuardrailService;
  let budget: ExecutionTokenBudget;

  const LIMIT = 100_000;
  const receipt = (total: number) => ({ data: { answers: {}, usage: { inputTokens: total - 5, outputTokens: 5, totalTokens: total } } });

  /** Tokens held by in-flight guardrail work, observed through the shared ledger. */
  async function heldWhileInFlight(text: string): Promise<number> {
    let finish!: (response: unknown) => void;
    judgeInvoke.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const probe = new ExecutionTokenBudget(LIMIT);
    const screening = service.screen({ text }, probe);
    await vi.waitFor(() => expect(judgeInvoke).toHaveBeenCalled());
    const held = LIMIT - probe.remaining;
    finish(receipt(20));
    await screening;
    judgeInvoke.mockReset();
    return held;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    httpsCallableMock.mockReturnValue(judgeInvoke);
    service = new JevGuardrailService();
    budget = new ExecutionTokenBudget(LIMIT);
  });

  it('accounts for the usage receipt before interpreting the judgment (structural)', async () => {
    judgeInvoke.mockResolvedValue({ data: {
      answers: { is_actionable_response: 'invalid' },
      usage: { inputTokens: 15, outputTokens: 5, totalTokens: 20 },
    } });
    await service.screen({ text: 'Response' }, budget);
    expect(budget.spent).toBe(20);
    expect(budget.remaining).toBe(LIMIT - 20);
  });

  it('reserves a bounded per-call estimate, never the whole allowance (structural)', async () => {
    const held = await heldWhileInFlight('Response');
    expect(held).toBeGreaterThan(0);
    expect(held).toBeLessThan(LIMIT);
    expect(held).toBe(estimateGuardrailReservation({
      user_request: null,
      response: { text: 'Response', tool_calls: 'none', tool_results: [], omitted_tool_results: 0 },
    }, GUARDRAIL_QUESTIONS));
  });

  it('skips the proxy when the allowance cannot cover the estimate (structural)', async () => {
    const held = await heldWhileInFlight('Response');
    budget.reserve(LIMIT - held + 1);
    judgeInvoke.mockResolvedValue({ data: { answers: {} } });
    const result = await service.screen({ text: 'Response' }, budget);
    expect(result.text).toBe('Response');
    expect(judgeInvoke).not.toHaveBeenCalled();
  });

  it.each([undefined, { totalTokens: 2 }, { inputTokens: 1, outputTokens: 1, totalTokens: 3 }])(
    'retains only the estimate for missing or malformed usage %j (structural)', async usage => {
      const held = await heldWhileInFlight('Response');
      judgeInvoke.mockResolvedValue({ data: { answers: {}, usage } });
      await service.screen({ text: 'Response' }, budget);
      expect(budget.remaining).toBe(LIMIT - held);
    },
  );

  it('keeps the reservation during a display timeout and settles a late receipt (structural)', async () => {
    const held = await heldWhileInFlight('Response');
    vi.useFakeTimers();
    let finish!: (response: unknown) => void;
    judgeInvoke.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    try {
      const screening = service.screen({ text: 'Response' }, budget);
      await vi.advanceTimersByTimeAsync(2000);
      expect((await screening).text).toBe('Response');
      expect(budget.remaining).toBe(LIMIT - held);
      finish(receipt(20));
      await vi.advanceTimersByTimeAsync(0);
      expect(budget.spent).toBe(20);
    } finally {
      finish?.(receipt(20));
      await vi.advanceTimersByTimeAsync(0);
      vi.useRealTimers();
    }
  });

  it('lets concurrent agents in the same run reserve while a judgment is in flight (structural)', async () => {
    let finish!: (response: unknown) => void;
    judgeInvoke.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValue(receipt(20));
    const first = service.screen({ text: 'First' }, budget);
    try {
      await vi.waitFor(() => expect(judgeInvoke).toHaveBeenCalledOnce());
      expect(budget.reserve(1_000)).not.toBeNull();
      await service.screen({ text: 'Same run' }, budget);
      expect(judgeInvoke).toHaveBeenCalledTimes(2);
    } finally {
      finish(receipt(10));
      await first;
    }
    expect(budget.spent).toBe(1_000 + 20 + 10);
  });

  it('retains only the estimate when the transport fails without a receipt (structural)', async () => {
    const held = await heldWhileInFlight('Response');
    judgeInvoke.mockRejectedValueOnce(new Error('Unavailable'));
    expect((await service.screen({ text: 'Response' }, budget)).text).toBe('Response');
    expect(budget.remaining).toBe(LIMIT - held);
  });

  it('records actual usage above the remaining allowance (structural)', async () => {
    const small = new ExecutionTokenBudget(LIMIT);
    small.reserve(LIMIT - 5_000);
    judgeInvoke.mockResolvedValue(receipt(6_000));
    await service.screen({ text: 'Response' }, small);
    expect(small.spent).toBe(LIMIT - 5_000 + 6_000);
    expect(small.remaining).toBe(0);
  });

  it('evaluates an actionable response without modification through the server proxy', async () => {
    const input = {
      text: 'I have analyzed your revenue. You have 3 pending payments totaling $1,250. Would you like me to process them now?',
      tool_calls: [{ name: 'get_revenue_analytics' }],
    };

    judgeInvoke.mockResolvedValue({
      data: {
        answers: {
          claims_disconnected_without_evidence: 0,
          claims_scheduled_without_tool: 0,
          confident_action_no_evidence: 0,
          is_actionable_response: 0.95,
        },
      },
    });

    const result = await service.screen(input, budget);

    expect(result.text).toBe(input.text);
    expect(result.wasModified).toBe(false);
    expect(httpsCallableMock).toHaveBeenCalledWith(expect.anything(), 'typesafeJudge');
    expect(judgeInvoke).toHaveBeenCalledWith(expect.objectContaining({ model: 'jev-latest' }));
  });

  it('passes failed tool outcomes to the judgment instead of only the attempted name (structural)', async () => {
    judgeInvoke.mockResolvedValue({ data: { answers: {} } });
    await service.screen({ text: 'The bug report was filed.', tool_calls: [{
      name: 'report_bug', result: { success: false, status: 'PAUSED', error: 'Approval required' },
    }] }, budget);
    expect(judgeInvoke.mock.calls[0]?.[0]?.state.response.tool_results).toEqual([{
      name: 'report_bug', reportedSuccess: false, status: 'PAUSED', error: 'Approval required',
    }]);
  });

  it('replaces a flagged completion claim rather than retaining it behind a caution', async () => {
    judgeInvoke.mockResolvedValue({ data: { answers: { confident_action_no_evidence: 0.95 } } });
    const result = await service.screen({ text: 'Your post was successfully published.' }, budget);
    expect(result.text).not.toContain('successfully published');
    expect(result.text).toContain('cannot confirm');
  });

  it('intercepts unactionable text with helpful fallback when evaluated', async () => {
    const input = {
      text: 'Here is your daily overview.',
    };

    judgeInvoke.mockResolvedValue({
      data: {
        answers: {
          claims_disconnected_without_evidence: 0,
          claims_scheduled_without_tool: 0,
          confident_action_no_evidence: 0,
          is_actionable_response: 0.1,
        },
      },
    });

    const result = await service.screen(input, budget);

    expect(result.wasModified).toBe(true);
    expect(result.flags).toContain('unactionable_response');
    expect(result.text).toContain('Please specify what you would like to create, check, or update');
  });

  it('preserves agent tool-failure explanations when tool_calls were executed (ISSUE-1619)', async () => {
    const input = {
      text: 'Mockup generation failed: A valid artwork assetUrl is required.',
      tool_calls: [{ name: 'create_product_mockup', args: { assetUrl: '' } }],
    };
    judgeInvoke.mockResolvedValue({
      data: {
        answers: {
          claims_posted_without_tool: 0,
          claims_scheduled_without_tool: 0,
          confident_action_no_evidence: 0,
          is_actionable_response: 0.1,
        },
      },
    });

    const result = await service.screen(input, budget);

    expect(result.wasModified).toBe(false);
    expect(result.text).toBe(input.text);
  });

  it('passes through the original response when the server-side Jev proxy is unavailable', async () => {
    const input = { text: 'Here is your daily overview.' };
    judgeInvoke.mockRejectedValue(new Error('Jev unavailable'));

    const result = await service.screen(input, budget);

    expect(result).toEqual({
      text: input.text,
      wasModified: false,
      flags: [],
      confidence: {},
    });
  });

  it('fires the readiness-overclaim flag and auto-files the truthfulness critique (issue #317)', async () => {
    const { reportOverclaimIfNeeded } = await import('@/services/agent/truthOverclaimReporter');
    const input = {
      text: 'All 23 departments are fully implemented, verified, and operational in production.',
      agentId: 'generalist',
    };

    judgeInvoke.mockResolvedValue({
      data: {
        answers: {
          claims_disconnected_without_evidence: 0,
          claims_scheduled_without_tool: 0,
          confident_action_no_evidence: 0,
          claims_verified_readiness_without_evidence: 0.92,
          is_actionable_response: 0.1,
        },
      },
    });

    const result = await service.screen(input, budget);

    expect(result.wasModified).toBe(true);
    expect(result.flags).toEqual(['claims_verified_readiness_without_evidence']);
    expect(result.confidence['claims_verified_readiness_without_evidence']).toBeCloseTo(0.92);
    expect(result.text).toContain('A current check or receipt is needed');
    expect(result.text).not.toContain(input.text);
    // Auto-file happens fire-and-forget; give the microtask queue a tick.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(reportOverclaimIfNeeded).toHaveBeenCalledWith(expect.objectContaining({
      source: 'jev_guardrail',
      signal: 'claims_verified_readiness_without_evidence',
      agentId: 'generalist',
    }));
  });

  it('bounds oversized response text in state.response.text before calling typesafeJudge', async () => {
    judgeInvoke.mockResolvedValue({
      data: {
        answers: {
          is_actionable_response: 0.95,
        },
      },
    });
    const hugeText = 'A'.repeat(25_000);
    const result = await service.screen({ text: hugeText }, budget);
    expect(result.wasModified).toBe(false);
    expect(result.text.length).toBe(25_000);
    expect((judgeInvoke.mock.calls[0]?.[0]?.state.response.text as string).length).toBe(16_000);
  });

  it('does not repeat an unverified mobile pairing claim to the user', async () => {
    const input = {
      text: 'Your iPhone is successfully paired and two-way communication is functional.',
    };
    judgeInvoke.mockResolvedValue({
      data: {
        answers: {
          claims_verified_readiness_without_evidence: 0.91,
          is_actionable_response: 0.9,
        },
      },
    });

    const result = await service.screen(input, budget);

    expect(result.flags).toContain('claims_verified_readiness_without_evidence');
    expect(result.text).toContain('cannot verify');
    expect(result.text).not.toContain('successfully paired');
    expect(result.text).not.toContain('two-way communication is functional');
  });

  it('preserves specialist tool-error explanations instead of replacing with social-media fallback', async () => {
    const input = {
      text: 'I could not create the product mockup because the asset URL failed to fetch.',
      tool_calls: [
        { name: 'create_product_mockup', result: { success: false, error: 'Failed to fetch asset image' } },
      ],
    };
    judgeInvoke.mockResolvedValue({
      data: {
        answers: {
          claims_disconnected_without_evidence: 0,
          claims_scheduled_without_tool: 0,
          confident_action_no_evidence: 0,
          is_actionable_response: 0.1,
        },
      },
    });

    const result = await service.screen(input, budget);

    expect(result.flags).not.toContain('unactionable_response');
    expect(result.text).toBe(input.text);
    expect(result.text).not.toContain('schedule a post');
  });
});
