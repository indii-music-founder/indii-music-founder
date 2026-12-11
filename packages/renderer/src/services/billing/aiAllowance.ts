/**
 * How much of the plan's monthly AI allowance a customer has used, as a whole
 * percent. The allowance is a dollar limit on indii's own AI cost (see
 * BUDGET_LIMITS in the functions package); customers see only the percent.
 */
export interface AiAllowance {
    /** Whole percent of this month's allowance used, 0 to 100. */
    percentUsed: number;
    /** False when the plan includes no indii-paid AI (own key or credits only). */
    included: boolean;
}

export function aiAllowanceFrom(monthlyUsed: number, monthlyLimit: number): AiAllowance {
    if (!Number.isFinite(monthlyLimit) || monthlyLimit <= 0) {
        return { percentUsed: 0, included: false };
    }
    const used = Number.isFinite(monthlyUsed) && monthlyUsed > 0 ? monthlyUsed : 0;
    const percent = Math.min(100, Math.round((used / monthlyLimit) * 100));
    // Never show 0% once anything was spent, so the bar moves on first use.
    return { percentUsed: used > 0 && percent === 0 ? 1 : percent, included: true };
}
