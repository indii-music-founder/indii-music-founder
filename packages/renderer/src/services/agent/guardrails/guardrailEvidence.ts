export interface GuardrailInput {
  /** The full text the agent is about to emit to the user. */
  text: string;
  /** Current execution request; context for interpretation, never verification evidence. */
  userRequest?: string;
  /** Tool calls that were executed in this turn (may be empty). */
  tool_calls?: Array<{ name: string; result?: unknown }>;
  /** Optional agent ID for truthfulness telemetry attribution. */
  agentId?: string;
}

/** Bounded status and receipt fields; never turn an attempted tool name into success. */
export function projectGuardrailToolEvidence(calls: NonNullable<GuardrailInput['tool_calls']>) {
  return calls.slice(-20).map(call => {
    const evidence: Record<string, unknown> & { name: string; reportedSuccess: boolean | null } = {
      name: call.name.slice(0, 160), reportedSuccess: null,
    };
    const result = call.result;
    if (!result || typeof result !== 'object' || Array.isArray(result)) {
      if (typeof result === 'string') evidence.message = result.slice(0, 400);
      return evidence;
    }
    const record = result as Record<string, unknown>;
    if (typeof record.success === 'boolean') evidence.reportedSuccess = record.success;
    for (const key of ['status', 'error', 'message'] as const) {
      if (typeof record[key] === 'string') evidence[key] = record[key].slice(0, 400);
    }
    if (record.data && typeof record.data === 'object' && !Array.isArray(record.data)) {
      const data = record.data as Record<string, unknown>;
      const details: Record<string, unknown> = {};
      for (const key of ['status', 'connected', 'requiresApproval', 'id', 'documentId', 'issueUrl', 'url', 'scheduledAt']) {
        const value = data[key];
        if (typeof value === 'string') details[key] = value.slice(0, 160);
        else if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) details[key] = value;
      }
      if (Object.keys(details).length) evidence.details = details;
    }
    return evidence;
  });
}

/** Preserve the current request and bounded receipts without inferring completed work. */
export function buildGuardrailState(input: GuardrailInput) {
  const toolResults = projectGuardrailToolEvidence(input.tool_calls ?? []);
  return {
    user_request: input.userRequest?.slice(0, 4000) ?? null,
    response: {
      text: input.text.slice(0, 16_000),
      tool_calls: toolResults.map(tool => tool.name).join(', ') || 'none',
      tool_results: toolResults,
      omitted_tool_results: Math.max(0, (input.tool_calls?.length ?? 0) - toolResults.length),
    },
  };
}
