import React, { useState } from 'react';
import { Loader2 } from 'lucide-react';
import {
    comparePlanToActuals,
    formatBasisUnitsPercent,
    formatUsdMicros,
    type OwnedReleaseBudgetActuals,
    type ReleaseBudgetInput,
} from '@indii/shared';
import { budgetPlanErrorMessage, getReleaseBudgetActuals } from '@/services/finance/BudgetPlanService';
import { CATEGORY_LABELS } from '@/modules/finance/components/releaseBudgetForm';

/**
 * Plan vs actual after release (BOS plan §5.2): the plan on screen beside the
 * ad budget committed through indii campaigns and the earnings on the
 * artist's statements for this release. Read on request, never projected.
 */

type State =
    | { kind: 'idle' }
    | { kind: 'loading' }
    | { kind: 'not_found' }
    | { kind: 'ready'; actuals: OwnedReleaseBudgetActuals }
    | { kind: 'error'; message: string };

const signedUsd = (micros: number) => (micros > 0 ? `+${formatUsdMicros(micros)}` : micros < 0 ? `−${formatUsdMicros(-micros)}` : formatUsdMicros(0));

export function PlanVsActualPanel({ releaseId, plan, onUseCommitted }: {
    releaseId: string;
    plan: ReleaseBudgetInput | null;
    onUseCommitted: (actuals: OwnedReleaseBudgetActuals) => void;
}) {
    const [state, setState] = useState<State>({ kind: 'idle' });

    const load = async () => {
        setState({ kind: 'loading' });
        try {
            const actuals = await getReleaseBudgetActuals(releaseId);
            setState(actuals.access === 'owner' ? { kind: 'ready', actuals } : { kind: 'not_found' });
        } catch (error) {
            setState({ kind: 'error', message: budgetPlanErrorMessage(error, 'Actuals could not be loaded. Try again in a minute.') });
        }
    };

    return (
        <section className="rounded-xl border border-gray-800 p-4 space-y-3" aria-labelledby="plan-vs-actual-heading">
            <div className="flex items-center justify-between gap-3">
                <h4 id="plan-vs-actual-heading" className="text-xs font-bold text-gray-400 uppercase tracking-widest">After release: plan vs actual</h4>
                <button type="button" disabled={state.kind === 'loading'} onClick={() => void load()} className="text-xs text-gray-200 underline disabled:opacity-40">
                    {state.kind === 'ready' ? 'Refresh actuals' : 'Compare with actuals'}
                </button>
            </div>
            {state.kind === 'idle' && <p className="text-xs text-gray-500">Compares this plan with the ad budget committed through indii and the earnings on your statements for this release.</p>}
            {state.kind === 'loading' && <div className="flex justify-center py-3" role="status" aria-label="Loading actuals"><Loader2 size={14} className="animate-spin text-gray-500" aria-hidden="true" /></div>}
            {state.kind === 'error' && <p role="alert" className="text-sm text-red-400">{state.message}</p>}
            {state.kind === 'not_found' && <p className="text-sm text-gray-400">Actuals are shown only for releases you own in Publishing.</p>}
            {state.kind === 'ready' && <Actuals actuals={state.actuals} plan={plan} onUseCommitted={onUseCommitted} />}
        </section>
    );
}

function Actuals({ actuals, plan, onUseCommitted }: { actuals: OwnedReleaseBudgetActuals; plan: ReleaseBudgetInput | null; onUseCommitted: (actuals: OwnedReleaseBudgetActuals) => void }) {
    const { adSpend, earnings } = actuals;
    const comparison = plan ? comparePlanToActuals(plan, actuals) : null;
    const notes: string[] = [];
    if (adSpend.campaigns === 0) notes.push('No ad budget committed through indii for this release.');
    else notes.push('Committed is what indii campaigns set aside on the ad platforms, not what the platforms report as delivered.');
    if (earnings.isrcs.length === 0) notes.push('This release has no ISRC on record, so no earnings can be matched to it.');
    else if (earnings.records === 0) notes.push('No statement lines for this release yet.');
    if (earnings.unreviewedRecords > 0) notes.push(`${earnings.unreviewedRecords.toLocaleString('en-US')} of ${earnings.records.toLocaleString('en-US')} statement lines are not reconciled yet.`);
    if (adSpend.truncated || earnings.truncated) notes.push('Only part of your records was read, so these figures may be low.');

    return (
        <div className="space-y-3" aria-live="polite">
            {comparison && comparison.ads.length > 0 && (
                <table className="w-full text-sm">
                    <caption className="text-left text-xs text-gray-500 pb-1">Ad spend</caption>
                    <thead><tr className="text-left text-[11px] text-gray-500"><th scope="col" className="font-medium">Platform</th><th scope="col" className="font-medium text-right">Planned</th><th scope="col" className="font-medium text-right">Committed</th><th scope="col" className="font-medium text-right">Difference</th></tr></thead>
                    <tbody>
                        {comparison.ads.map(row => (
                            <tr key={row.category} className="text-gray-200">
                                <td className="py-1">{CATEGORY_LABELS[row.category]}</td>
                                <td className="py-1 text-right tabular-nums">{formatUsdMicros(row.plannedMicros)}</td>
                                <td className="py-1 text-right tabular-nums">{formatUsdMicros(row.committedMicros)}</td>
                                <td className="py-1 text-right tabular-nums">{signedUsd(row.differenceMicros)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
            {adSpend.unattributedMicros > 0 && <p className="text-xs text-gray-400">Also committed, platform split not on record: {formatUsdMicros(adSpend.unattributedMicros)}.</p>}
            <dl className="grid grid-cols-2 gap-3 text-sm">
                <div>
                    <dt className="text-xs text-gray-500">Streams so far</dt>
                    <dd className="text-white font-bold tabular-nums">
                        {earnings.streams.toLocaleString('en-US')}
                        {comparison?.streams.breakEven != null && comparison.streams.progressBasisUnits !== null && (
                            <span className="block text-xs font-normal text-gray-400">of {comparison.streams.breakEven.toLocaleString('en-US')} to break even ({formatBasisUnitsPercent(comparison.streams.progressBasisUnits)})</span>
                        )}
                    </dd>
                </div>
                <div>
                    <dt className="text-xs text-gray-500">Net earned so far</dt>
                    <dd className="text-white font-bold tabular-nums">{earnings.netMicros < 0 ? `−${formatUsdMicros(-earnings.netMicros)}` : formatUsdMicros(earnings.netMicros)}</dd>
                </div>
            </dl>
            {comparison && (
                <p className="text-sm text-gray-200">
                    {comparison.recoupment.costMicros === 0
                        ? 'This plan has no costs to recoup.'
                        : comparison.recoupment.progress.status === 'recouped'
                            ? `Recouped: your share so far (${formatUsdMicros(comparison.recoupment.ownerNetMicros)}) covers the plan’s ${formatUsdMicros(comparison.recoupment.costMicros)} in costs.`
                            : `Your share so far is ${formatUsdMicros(comparison.recoupment.ownerNetMicros)} of ${formatUsdMicros(comparison.recoupment.costMicros)} in costs (${formatBasisUnitsPercent(comparison.recoupment.progress.progressBasisUnits)}); ${formatUsdMicros(comparison.recoupment.progress.remainingMicros)} still to recoup.`}
                </p>
            )}
            {!comparison && <p className="text-xs text-gray-500">Finish the plan above to compare it with these figures.</p>}
            <ul className="text-xs text-gray-500 list-disc pl-5 space-y-0.5">{notes.map(text => <li key={text}>{text}</li>)}</ul>
            {adSpend.totalMicros > 0 && (
                <button type="button" onClick={() => onUseCommitted(actuals)} className="text-xs text-gray-200 underline">Use committed ad spend in this plan (replaces your ad lines)</button>
            )}
            <p className="text-[11px] text-gray-600">As of {new Date(actuals.asOf).toLocaleString()}.</p>
        </div>
    );
}
