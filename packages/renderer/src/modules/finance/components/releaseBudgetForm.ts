import {
    MIN_PLATFORM_CAMPAIGN_BUDGET_CENTS,
    TOTAL_SHARE_UNITS,
    formatBasisUnitsPercent,
    formatUsdMicros,
    parsePercentToBasisUnits,
    parseUsdToMicros,
    type BudgetCostCategory,
    type BudgetCostSource,
    type BudgetPlanDocument,
    type OwnedReleaseBudgetActuals,
    type ReleaseBudgetInput,
} from '@indii/shared';
import type { HistoricalRate } from '@/services/finance/BudgetPlanService';

/**
 * Form state for the release budget planner and its conversion to the shared
 * budget input. Typed text is parsed exactly (no floats); anything missing or
 * unreadable is listed in plain words instead of being filled in.
 */

export interface CostRow { id: string; category: BudgetCostCategory; label: string; amount: string; source: BudgetCostSource }
export interface RecipientRow { id: string; label: string; percent: string; role: 'owner' | 'collaborator' }
export interface RateState { mode: 'history' | 'estimate' | 'unset'; estimate: string; estimateLabel: string }
export interface BudgetForm { costs: CostRow[]; recipients: RecipientRow[]; rate: RateState }

export const CATEGORY_LABELS: Record<BudgetCostCategory, string> = {
    ads_meta: 'Ads: Meta',
    ads_tiktok: 'Ads: TikTok',
    ads_google: 'Ads: Google',
    artwork: 'Artwork',
    video: 'Video',
    distribution: 'Distribution',
    mastering: 'Mastering',
    other: 'Other',
};

export const SOURCE_LABELS: Record<BudgetCostSource, string> = {
    actual: 'Paid',
    quoted: 'Quoted',
    user_estimate: 'Your estimate',
    adapter_minimum: 'Platform minimum',
};

export const isAdCategory = (category: BudgetCostCategory) => category.startsWith('ads_');
export const PLATFORM_MINIMUM_TEXT = formatUsdMicros(MIN_PLATFORM_CAMPAIGN_BUDGET_CENTS * 10_000).slice(1);

let nextRowId = 0;
export const rowId = (prefix: string) => `${prefix}_${++nextRowId}`;

export const emptyForm = (): BudgetForm => ({
    costs: [],
    recipients: [{ id: 'owner', label: 'You', percent: '100', role: 'owner' }],
    rate: { mode: 'unset', estimate: '', estimateLabel: '' },
});

export const newCostRow = (): CostRow => ({ id: rowId('cost'), category: 'other', label: '', amount: '', source: 'user_estimate' });
export const newRecipientRow = (): RecipientRow => ({ id: rowId('recipient'), label: '', percent: '', role: 'collaborator' });

/** Plain input text for micros, e.g. 1_234_500_000 → "1234.50". */
const microsToInput = (micros: number, decimals: number) => formatUsdMicros(micros, decimals, decimals > 2).slice(1).replace(/,/g, '');

/** A saved plan back into the form. The owner's recipient key is the owner's uid. */
export function formFromPlan(plan: BudgetPlanDocument): BudgetForm {
    const { budget } = plan;
    return {
        costs: budget.costs.map(line => ({ id: rowId('cost'), category: line.category, label: line.label ?? '', amount: microsToInput(line.amountMicros, 2), source: line.source })),
        recipients: budget.recipients.map(recipient => ({
            id: recipient.role === 'owner' ? 'owner' : rowId('recipient'),
            label: recipient.label,
            percent: formatBasisUnitsPercent(recipient.shareBasisUnits).replace('%', ''),
            role: recipient.role,
        })),
        rate: budget.revenue.source === 'artist_history'
            ? { mode: 'history', estimate: '', estimateLabel: '' }
            : { mode: 'estimate', estimate: microsToInput(budget.revenue.perStreamMicros, 6), estimateLabel: budget.revenue.assumptionLabel },
    };
}

export const COMMITTED_AD_LABEL = 'Committed through indii campaigns';
export const UNATTRIBUTED_AD_LABEL = 'Ads committed through indii, platform split not on record';

/**
 * The form with its ad lines replaced by the ad budget committed through indii
 * campaigns, marked as paid. Other cost lines stay as they are.
 */
export function applyCommittedAdSpend(form: BudgetForm, actuals: OwnedReleaseBudgetActuals): BudgetForm {
    const kept = form.costs.filter(row => !isAdCategory(row.category) && !(row.category === 'other' && row.label === UNATTRIBUTED_AD_LABEL));
    const committed: CostRow[] = actuals.adSpend.byCategory
        .filter(row => row.committedMicros > 0)
        .map(row => ({ id: rowId('cost'), category: row.category, label: COMMITTED_AD_LABEL, amount: microsToInput(row.committedMicros, 2), source: 'actual' }));
    if (actuals.adSpend.unattributedMicros > 0) {
        committed.push({ id: rowId('cost'), category: 'other', label: UNATTRIBUTED_AD_LABEL, amount: microsToInput(actuals.adSpend.unattributedMicros, 2), source: 'actual' });
    }
    return { ...form, costs: [...kept, ...committed] };
}

export function historyLabel(history: HistoricalRate): string {
    const parts = [`Your statements: ${history.streams.toLocaleString('en-US')} streams across ${history.records.toLocaleString('en-US')} records`];
    if (history.unreviewedRecords > 0) parts.push(`${history.unreviewedRecords.toLocaleString('en-US')} not yet reconciled`);
    if (history.truncated) parts.push('first 2,000 records only');
    return parts.join('; ').slice(0, 160);
}

export type BuildResult = { ok: true; input: ReleaseBudgetInput } | { ok: false; missing: string[] };

/** The form as a budget input, or what is still missing. */
export function buildBudgetInput(form: BudgetForm, ownerUid: string, history: HistoricalRate | null): BuildResult {
    const missing: string[] = [];
    if (form.costs.length === 0) missing.push('Add at least one cost.');
    const costs = form.costs.map((row, index) => {
        const amountMicros = parseUsdToMicros(row.amount);
        if (amountMicros === null) missing.push(`Cost ${index + 1} (${CATEGORY_LABELS[row.category]}): enter an amount like 250 or 250.00.`);
        return { category: row.category, ...(row.label.trim() ? { label: row.label.trim().slice(0, 80) } : {}), amountMicros: amountMicros ?? 0, source: row.source };
    });

    let revenue: ReleaseBudgetInput['revenue'] | null = null;
    if (form.rate.mode === 'history') {
        if (history) revenue = { perStreamMicros: history.perStreamMicros, source: 'artist_history', assumptionLabel: historyLabel(history) };
        else missing.push('There are no statements with streams to take a rate from. Enter your own estimate.');
    } else if (form.rate.mode === 'estimate') {
        const perStreamMicros = parseUsdToMicros(form.rate.estimate, 6);
        if (perStreamMicros === null || perStreamMicros < 1) missing.push('Enter your per-stream estimate, like 0.004.');
        if (!form.rate.estimateLabel.trim()) missing.push('Say what your per-stream estimate is based on.');
        if (perStreamMicros !== null && perStreamMicros >= 1 && form.rate.estimateLabel.trim()) {
            revenue = { perStreamMicros, source: 'user_estimate', assumptionLabel: form.rate.estimateLabel.trim().slice(0, 160) };
        }
    } else {
        missing.push('Choose a per-stream rate: your past statements or your own estimate.');
    }

    let unitTotal = 0;
    const recipients = form.recipients.map((row, index) => {
        const shareBasisUnits = parsePercentToBasisUnits(row.percent);
        if (shareBasisUnits === null) missing.push(`${row.label.trim() || `Person ${index + 1}`}: enter a share from 0 to 100.`);
        if (!row.label.trim()) missing.push(`Person ${index + 1}: enter a name.`);
        unitTotal += shareBasisUnits ?? 0;
        return {
            key: row.role === 'owner' ? ownerUid : row.id,
            label: row.label.trim().slice(0, 80) || `Person ${index + 1}`,
            role: row.role,
            shareBasisUnits: shareBasisUnits ?? 0,
        };
    });
    if (unitTotal !== TOTAL_SHARE_UNITS && !missing.some(text => text.includes('share from'))) {
        missing.push(`Shares add up to ${formatBasisUnitsPercent(unitTotal)}; they must add up to exactly 100%.`);
    }

    if (missing.length > 0 || !revenue) return { ok: false, missing };
    return { ok: true, input: { costs, revenue, recoupment: { recoupFrom: 'owner_share' }, recipients } };
}
