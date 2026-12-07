import React, { useEffect, useMemo, useState } from 'react';
import { Calculator, Loader2, Plus, Trash2 } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { BUDGET_COST_CATEGORIES, computeWaterfall, formatUsdMicros, type BudgetCostSource } from '@indii/shared';
import { useStore } from '@/core/store';
import {
    budgetPlanErrorMessage,
    getBudgetPlan,
    getHistoricalPerStreamRate,
    saveBudgetPlan,
    type HistoricalRate,
} from '@/services/finance/BudgetPlanService';
import {
    CATEGORY_LABELS,
    PLATFORM_MINIMUM_TEXT,
    SOURCE_LABELS,
    applyCommittedAdSpend,
    buildBudgetInput,
    emptyForm,
    formFromPlan,
    historyLabel,
    isAdCategory,
    newCostRow,
    newRecipientRow,
    type BudgetForm,
    type CostRow,
    type RecipientRow,
} from '@/modules/finance/components/releaseBudgetForm';
import { PlanVsActualPanel } from '@/modules/finance/components/PlanVsActualPanel';
import { RateAssumptionHint } from '@/modules/finance/components/RateAssumptionHint';

/**
 * Pre-release budget and break-even for one release (BOS plan §5.2). Every
 * figure carries where it came from; a result built on the artist's own
 * estimates says so. Nothing is filled in for the artist: with inputs
 * missing, the screen lists what is missing instead of showing numbers.
 */

const TYPED_SOURCES: BudgetCostSource[] = ['actual', 'quoted', 'user_estimate'];
const inputClass = 'w-full bg-white/5 border border-white/10 rounded-lg px-2 py-1.5 text-sm text-white focus:outline-none focus:border-dept-royalties';

type Load = { kind: 'idle' } | { kind: 'loading' } | { kind: 'ready'; revision: number } | { kind: 'error'; message: string };

export function ReleaseBudgetPlanner() {
    const { uid, releases, releasesLoading, fetchReleases } = useStore(useShallow(state => ({
        uid: state.user?.uid ?? null,
        releases: state.distribution.releases,
        releasesLoading: state.distribution.loading,
        fetchReleases: state.fetchReleases,
    })));
    const [releaseId, setReleaseId] = useState('');
    const [form, setForm] = useState<BudgetForm>(emptyForm);
    const [load, setLoad] = useState<Load>({ kind: 'idle' });
    const [history, setHistory] = useState<HistoricalRate | null>(null);
    const [saving, setSaving] = useState(false);
    const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

    useEffect(() => {
        if (uid && releases.length === 0) void fetchReleases();
    }, [uid, releases.length, fetchReleases]);

    useEffect(() => {
        if (!uid) return;
        let cancelled = false;
        getHistoricalPerStreamRate(uid).then(rate => { if (!cancelled) setHistory(rate); }, () => { if (!cancelled) setHistory(null); });
        return () => { cancelled = true; };
    }, [uid]);

    useEffect(() => {
        if (!uid || !releaseId) return;
        let cancelled = false;
        setLoad({ kind: 'loading' });
        setNotice(null);
        getBudgetPlan(uid, releaseId).then(loaded => {
            if (cancelled) return;
            if (loaded.kind === 'invalid') {
                setLoad({ kind: 'error', message: 'The saved budget for this release failed a check and can’t be shown. Saving a new one replaces it.' });
                setForm(emptyForm());
                return;
            }
            setForm(loaded.kind === 'plan' ? formFromPlan(loaded.plan) : emptyForm());
            setLoad({ kind: 'ready', revision: loaded.kind === 'plan' ? loaded.plan.revision : 0 });
        }, () => { if (!cancelled) setLoad({ kind: 'error', message: 'The budget could not be loaded. Check your connection and try again.' }); });
        return () => { cancelled = true; };
    }, [uid, releaseId]);

    const built = useMemo(() => (uid ? buildBudgetInput(form, uid, history) : null), [form, uid, history]);
    const result = useMemo(() => (built?.ok ? computeWaterfall(built.input) : null), [built]);

    const updateCost = (id: string, change: Partial<CostRow>) => setForm(current => ({ ...current, costs: current.costs.map(row => (row.id === id ? { ...row, ...change } : row)) }));
    const updateRecipient = (id: string, change: Partial<RecipientRow>) => setForm(current => ({ ...current, recipients: current.recipients.map(row => (row.id === id ? { ...row, ...change } : row)) }));

    const save = async () => {
        if (!built?.ok || saving) return;
        const release = releases.find(entry => entry.id === releaseId);
        const revision = load.kind === 'ready' ? load.revision : 0;
        setSaving(true);
        setNotice(null);
        try {
            const saved = await saveBudgetPlan({ releaseId, ...(release?.title ? { releaseTitle: release.title.slice(0, 160) } : {}), budget: built.input, expectedRevision: revision });
            setLoad({ kind: 'ready', revision: saved.revision });
            setNotice({ tone: 'ok', text: saved.changed ? `Budget saved (version ${saved.revision}).` : 'Nothing changed since the last save.' });
        } catch (error) {
            setNotice({ tone: 'error', text: budgetPlanErrorMessage(error) });
        } finally {
            setSaving(false);
        }
    };

    if (!uid) return <p className="text-sm text-gray-500">Sign in to plan a release budget.</p>;

    return (
        <section className="bg-[#121212] border border-gray-800 rounded-2xl p-6 shadow-xl space-y-5" aria-labelledby="release-budget-heading">
            <div className="flex items-start justify-between gap-4">
                <div>
                    <h3 id="release-budget-heading" className="text-sm font-bold text-white">Release budget and break-even</h3>
                    <p className="text-xs text-gray-500 mt-1">How many streams it takes before a release pays back what it cost. Costs come out of your share; collaborators are paid their full share from the first stream.</p>
                </div>
                <Calculator size={16} className="text-gray-600 shrink-0" aria-hidden="true" />
            </div>

            <div className="space-y-1">
                <label htmlFor="budget-release" className="text-xs text-gray-400 font-medium">Release</label>
                {releases.length === 0 ? (
                    <p className="text-sm text-gray-400">{releasesLoading ? 'Loading your releases…' : 'No releases yet. Create the release in Publishing first, then plan its budget here.'}</p>
                ) : (
                    <select id="budget-release" value={releaseId} onChange={event => setReleaseId(event.target.value)} className={inputClass}>
                        <option value="">Choose a release</option>
                        {releases.map(release => <option key={release.id} value={release.id}>{release.title || release.id}</option>)}
                    </select>
                )}
            </div>

            {releaseId && load.kind === 'loading' && (
                <div className="flex justify-center py-6" role="status" aria-label="Loading budget"><Loader2 size={16} className="animate-spin text-gray-500" aria-hidden="true" /></div>
            )}
            {releaseId && load.kind === 'error' && <p role="alert" className="text-sm text-red-400">{load.message}</p>}

            {releaseId && (load.kind === 'ready' || load.kind === 'error') && (
                <>
                    <fieldset className="space-y-2">
                        <legend className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-2">Costs</legend>
                        {form.costs.length === 0 && <p className="text-xs text-gray-500">No costs yet. Add what you have paid, been quoted, or expect to spend.</p>}
                        {form.costs.map((row, index) => (
                            <div key={row.id} className="grid grid-cols-2 md:grid-cols-[1fr_1fr_7rem_8rem_auto] gap-2 items-center">
                                <select aria-label={`Cost ${index + 1} category`} value={row.category} onChange={event => updateCost(row.id, { category: event.target.value as CostRow['category'] })} className={inputClass}>
                                    {BUDGET_COST_CATEGORIES.map(category => <option key={category} value={category}>{CATEGORY_LABELS[category]}</option>)}
                                </select>
                                <input aria-label={`Cost ${index + 1} note`} value={row.label} maxLength={80} placeholder="Note (optional)" onChange={event => updateCost(row.id, { label: event.target.value })} className={inputClass} />
                                <input aria-label={`Cost ${index + 1} amount in dollars`} value={row.amount} inputMode="decimal" placeholder="0.00" onChange={event => updateCost(row.id, { amount: event.target.value, ...(row.source === 'adapter_minimum' ? { source: 'user_estimate' } : {}) })} className={inputClass} />
                                <select aria-label={`Cost ${index + 1} source`} value={row.source} onChange={event => updateCost(row.id, { source: event.target.value as BudgetCostSource })} className={inputClass}>
                                    {(row.source === 'adapter_minimum' ? [...TYPED_SOURCES, 'adapter_minimum' as const] : TYPED_SOURCES).map(source => <option key={source} value={source} disabled={source === 'adapter_minimum'}>{SOURCE_LABELS[source]}</option>)}
                                </select>
                                <div className="flex gap-1 justify-end">
                                    {isAdCategory(row.category) && row.source !== 'adapter_minimum' && (
                                        <button type="button" onClick={() => updateCost(row.id, { amount: PLATFORM_MINIMUM_TEXT, source: 'adapter_minimum' })} className="text-[11px] text-gray-300 underline whitespace-nowrap">Use ${PLATFORM_MINIMUM_TEXT} minimum</button>
                                    )}
                                    <button type="button" aria-label={`Remove cost ${index + 1}`} onClick={() => setForm(current => ({ ...current, costs: current.costs.filter(entry => entry.id !== row.id) }))} className="p-1.5 text-gray-500 hover:text-red-400"><Trash2 size={14} aria-hidden="true" /></button>
                                </div>
                            </div>
                        ))}
                        <button type="button" onClick={() => setForm(current => ({ ...current, costs: [...current.costs, newCostRow()] }))} className="flex items-center gap-1 text-xs text-gray-300"><Plus size={12} aria-hidden="true" /> Add cost</button>
                    </fieldset>

                    <fieldset className="space-y-2">
                        <legend className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-2">What one stream earns</legend>
                        <label className="flex items-start gap-2 text-sm text-gray-200">
                            <input type="radio" name="rate-mode" checked={form.rate.mode === 'history'} disabled={!history} onChange={() => setForm(current => ({ ...current, rate: { ...current.rate, mode: 'history' } }))} />
                            <span>
                                {history ? <>From your statements: <strong>{formatUsdMicros(history.perStreamMicros, 6, true)}</strong> per stream <span className="block text-xs text-gray-500">{historyLabel(history)}</span></> : <span className="text-gray-500">From your statements: none with streams yet</span>}
                            </span>
                        </label>
                        <label className="flex items-center gap-2 text-sm text-gray-200">
                            <input type="radio" name="rate-mode" checked={form.rate.mode === 'estimate'} onChange={() => setForm(current => ({ ...current, rate: { ...current.rate, mode: 'estimate' } }))} />
                            My own estimate
                        </label>
                        {form.rate.mode === 'estimate' && (
                            <div className="grid grid-cols-1 md:grid-cols-[8rem_1fr] gap-2 pl-6">
                                <input aria-label="Per-stream estimate in dollars" value={form.rate.estimate} inputMode="decimal" placeholder="0.004" onChange={event => setForm(current => ({ ...current, rate: { ...current.rate, estimate: event.target.value } }))} className={inputClass} />
                                <input aria-label="What the estimate is based on" value={form.rate.estimateLabel} maxLength={160} placeholder="What is this based on?" onChange={event => setForm(current => ({ ...current, rate: { ...current.rate, estimateLabel: event.target.value } }))} className={inputClass} />
                            </div>
                        )}
                        <RateAssumptionHint rate={form.rate} history={history} />
                    </fieldset>

                    <fieldset className="space-y-2">
                        <legend className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-2">Who shares the income (your split for this plan)</legend>
                        {form.recipients.map((row, index) => (
                            <div key={row.id} className="grid grid-cols-[1fr_6rem_auto] gap-2 items-center">
                                <input aria-label={`Person ${index + 1} name`} value={row.label} disabled={row.role === 'owner'} maxLength={80} placeholder="Name" onChange={event => updateRecipient(row.id, { label: event.target.value })} className={inputClass} />
                                <input aria-label={`Person ${index + 1} share in percent`} value={row.percent} inputMode="decimal" placeholder="%" onChange={event => updateRecipient(row.id, { percent: event.target.value })} className={inputClass} />
                                {row.role === 'owner'
                                    ? <span className="w-7" />
                                    : <button type="button" aria-label={`Remove person ${index + 1}`} onClick={() => setForm(current => ({ ...current, recipients: current.recipients.filter(entry => entry.id !== row.id) }))} className="p-1.5 text-gray-500 hover:text-red-400"><Trash2 size={14} aria-hidden="true" /></button>}
                            </div>
                        ))}
                        <button type="button" onClick={() => setForm(current => ({ ...current, recipients: [...current.recipients, newRecipientRow()] }))} className="flex items-center gap-1 text-xs text-gray-300"><Plus size={12} aria-hidden="true" /> Add collaborator</button>
                    </fieldset>

                    <BudgetResult built={built} result={result} />

                    <PlanVsActualPanel
                        key={releaseId}
                        releaseId={releaseId}
                        plan={built?.ok ? built.input : null}
                        onUseCommitted={actuals => setForm(current => applyCommittedAdSpend(current, actuals))}
                    />

                    <button type="button" disabled={!built?.ok || saving} onClick={() => void save()} className="w-full rounded-xl bg-white text-black font-bold text-sm py-2.5 disabled:opacity-40">
                        {saving ? 'Saving…' : 'Save budget'}
                    </button>
                    {notice && <p role={notice.tone === 'error' ? 'alert' : 'status'} className={`text-sm ${notice.tone === 'error' ? 'text-red-400' : 'text-green-400'}`}>{notice.text}</p>}
                </>
            )}
        </section>
    );
}

function BudgetResult({ built, result }: { built: ReturnType<typeof buildBudgetInput> | null; result: ReturnType<typeof computeWaterfall> | null }) {
    if (!built || !built.ok || !result) {
        return (
            <div className="rounded-xl border border-dashed border-gray-700 p-4" aria-live="polite">
                <p className="text-sm text-gray-300 font-medium">No break-even yet. Still needed:</p>
                <ul className="mt-2 list-disc pl-5 text-xs text-gray-400 space-y-1">
                    {(built && 'missing' in built ? built.missing : []).map(text => <li key={text}>{text}</li>)}
                </ul>
            </div>
        );
    }
    const at = result.atBreakEven;
    return (
        <div className="rounded-xl border border-gray-800 p-4 space-y-3" aria-live="polite">
            <p className={`text-xs font-semibold ${result.basis === 'assumption_based' ? 'text-amber-300' : 'text-green-400'}`}>
                {result.basis === 'assumption_based' ? 'Built on your estimates' : 'Built on paid and quoted figures'}
            </p>
            {result.assumptions.length > 0 && (
                <ul className="text-xs text-amber-200/80 list-disc pl-5 space-y-0.5">{result.assumptions.map(text => <li key={text}>{text}</li>)}</ul>
            )}
            <dl className="grid grid-cols-2 gap-3 text-sm">
                <div><dt className="text-xs text-gray-500">Total cost</dt><dd className="text-white font-bold tabular-nums">{formatUsdMicros(result.totalCostMicros)}</dd></div>
                <div>
                    <dt className="text-xs text-gray-500">Break-even</dt>
                    <dd className="text-white font-bold tabular-nums">
                        {result.breakEvenStreams !== null
                            ? `${result.breakEvenStreams.toLocaleString('en-US')} streams`
                            : result.breakEvenBlockedBy === 'owner_has_no_share' ? 'Never: you have no share to pay costs from' : 'Beyond what this planner can count'}
                    </dd>
                </div>
            </dl>
            <p className="text-xs text-gray-500">
                Costs: {(Object.entries(result.costsBySource) as [BudgetCostSource, number][]).filter(([, micros]) => micros > 0).map(([source, micros]) => `${SOURCE_LABELS[source].toLowerCase()} ${formatUsdMicros(micros)}`).join(', ')}.
                {' '}Rate: {formatUsdMicros(result.revenue.perStreamMicros, 6, true)} per stream ({result.revenue.source === 'artist_history' ? 'your statements' : 'your estimate'}).
            </p>
            {at && (
                <table className="w-full text-sm">
                    <caption className="text-left text-xs text-gray-500 pb-1">At break-even ({formatUsdMicros(at.netMicros)} earned)</caption>
                    <thead><tr className="text-left text-[11px] text-gray-500"><th scope="col" className="font-medium">Who</th><th scope="col" className="font-medium text-right">Share</th><th scope="col" className="font-medium text-right">Toward costs</th><th scope="col" className="font-medium text-right">Paid</th></tr></thead>
                    <tbody>
                        {at.perRecipient.map(leg => (
                            <tr key={leg.key} className="text-gray-200">
                                <td className="py-1">{leg.label}</td>
                                <td className="py-1 text-right tabular-nums">{formatUsdMicros(leg.shareMicros)}</td>
                                <td className="py-1 text-right tabular-nums">{formatUsdMicros(leg.recoupedMicros)}</td>
                                <td className="py-1 text-right tabular-nums">{formatUsdMicros(leg.paidMicros)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
        </div>
    );
}
