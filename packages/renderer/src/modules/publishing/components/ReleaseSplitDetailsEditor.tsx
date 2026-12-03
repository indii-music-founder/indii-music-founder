import React, { useId, useState } from 'react';
import type { ExtendedGoldenMetadata } from '@/services/metadata/types';
import {
    getReleaseSplitSections,
    saveMissingReleaseSplits,
    type SplitRole,
    type SplitSection,
} from '@/services/legal/ReleaseSplitDetailsService';

const SECTIONS = {
    compositionSplits: { label: 'Composition shares', roles: ['songwriter', 'producer'] },
    recordingSplits: { label: 'Recording shares', roles: ['performer', 'producer', 'songwriter', 'other'] },
} as const;
const SECTION_KEYS = Object.keys(SECTIONS) as SplitSection[];

interface Row {
    id: number;
    legalName: string;
    role: SplitRole;
    percentage: string;
}

function blankRow(id: number, role: SplitRole): Row {
    return { id, legalName: '', role, percentage: '' };
}

export function ReleaseSplitDetailsEditor({ releaseId, metadata, onClose }: {
    releaseId: string;
    metadata: ExtendedGoldenMetadata;
    onClose: () => void;
}) {
    const heading = useId();
    const [missing] = useState(() => {
        const sections = getReleaseSplitSections({ ...metadata });
        return SECTION_KEYS.filter(section => sections[section].length === 0);
    });
    const [rows, setRows] = useState<Record<SplitSection, Row[]>>({
        compositionSplits: [blankRow(1, 'songwriter')],
        recordingSplits: [blankRow(1, 'performer')],
    });
    const [nextId, setNextId] = useState(2);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    function updateRow(section: SplitSection, id: number, changes: Partial<Row>) {
        setRows(current => ({
            ...current, [section]: current[section].map(row => row.id === id ? { ...row, ...changes } : row),
        }));
    }

    async function save(event: React.FormEvent) {
        event.preventDefault();
        if (busy) return;
        setError(null);
        setBusy(true);
        try {
            await saveMissingReleaseSplits(releaseId, Object.fromEntries(missing.map(section => [
                section, rows[section].map(row => ({
                    legalName: row.legalName.trim(), role: row.role, percentage: Number(row.percentage),
                })),
            ])));
            onClose();
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : 'Could not save the split details. Try again.');
        } finally {
            setBusy(false);
        }
    }

    return (
        <form aria-labelledby={heading} onSubmit={save} className="space-y-4 rounded-2xl border border-gray-800 bg-gray-900 p-4">
            <h2 id={heading} className="font-semibold text-white">Add missing splits</h2>
            <p className="text-sm text-gray-300">Enter the agreed shares for {metadata.trackTitle}. Each section must total 100%.</p>
            {SECTION_KEYS.filter(section => !missing.includes(section)).map(section => (
                <p key={section} className="text-sm text-gray-300">{SECTIONS[section].label} already on file.</p>
            ))}
            {missing.map(section => {
                const { label, roles } = SECTIONS[section];
                return (
                    <fieldset key={section} disabled={busy} className="space-y-3">
                        <legend className="font-semibold text-white">{label}</legend>
                        {rows[section].map((row, index) => (
                            <fieldset key={row.id} className="flex flex-wrap items-end gap-2">
                                <legend className="text-sm text-gray-300">Holder {index + 1}</legend>
                                <label className="text-sm text-gray-300">
                                    Legal name
                                    <input required value={row.legalName} onChange={event => updateRow(section, row.id, { legalName: event.target.value })}
                                        className="block rounded border border-gray-600 bg-gray-950 p-2 text-white" />
                                </label>
                                <label className="text-sm text-gray-300">
                                    Role
                                    <select value={row.role} onChange={event => updateRow(section, row.id, { role: event.target.value as SplitRole })}
                                        className="block rounded border border-gray-600 bg-gray-950 p-2 text-white">
                                        {roles.map(role => <option key={role} value={role}>{role}</option>)}
                                    </select>
                                </label>
                                <label className="text-sm text-gray-300">
                                    Share (%)
                                    <input type="number" required min="0.0001" max="100" step="0.0001" value={row.percentage}
                                        onChange={event => updateRow(section, row.id, { percentage: event.target.value })}
                                        className="block w-24 rounded border border-gray-600 bg-gray-950 p-2 text-white" />
                                </label>
                                {rows[section].length > 1 && (
                                    <button type="button" aria-label={`Remove holder ${index + 1} from ${label.toLowerCase()}`}
                                        className="p-2 text-sm text-gray-200"
                                        onClick={() => setRows(current => ({ ...current, [section]: current[section].filter(item => item.id !== row.id) }))}>
                                        Remove
                                    </button>
                                )}
                            </fieldset>
                        ))}
                        <button type="button" disabled={rows[section].length >= 50} className="text-sm font-semibold text-white disabled:opacity-50"
                            onClick={() => {
                                setRows(current => ({ ...current, [section]: [...current[section], blankRow(nextId, roles[0])] }));
                                setNextId(id => id + 1);
                            }}>
                            Add holder to {label.toLowerCase()}
                        </button>
                    </fieldset>
                );
            })}
            {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
            <div className="flex gap-3">
                <button type="submit" disabled={busy || !missing.length} className="rounded bg-white px-4 py-2 text-sm font-semibold text-black disabled:opacity-50">
                    {busy ? 'Saving…' : 'Save splits'}
                </button>
                <button type="button" disabled={busy} onClick={onClose} className="px-4 py-2 text-sm text-white">Cancel</button>
            </div>
        </form>
    );
}
