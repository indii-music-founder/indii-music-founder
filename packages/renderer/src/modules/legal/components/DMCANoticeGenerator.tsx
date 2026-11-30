import React, { useState, useEffect } from 'react';
import { Shield, Copy, Download, CheckCircle2, AlertTriangle, FileText } from 'lucide-react';
import { useStore } from '@/core/store';
import { useShallow } from 'zustand/react/shallow';
import { logger } from '@/utils/logger';
import { buildDmcaNotice, DMCA_AGENT_DIRECTORY_URL, type CopyrightWorkType, type SignerCapacity } from '@/services/legal/takedownNotices';

/* ================================================================== */
/*  DMCA / Takedown Notice Generator                                    */
/* ================================================================== */

type Platform = 'YouTube' | 'Spotify' | 'SoundCloud' | 'TikTok' | 'Other';

interface DMCAForm {
    infringerUrl: string;
    platform: Platform;
    infringingDescription: string;
    originalTitle: string;
    workType: CopyrightWorkType;
    isrc: string;
    copyrightOwner: string;
    capacity: SignerCapacity | '';
    contactAddress: string;
    contactPhone: string;
    contactEmail: string;
    signature: string;
    confirmed: boolean;
}

const INITIAL_FORM: DMCAForm = {
    infringerUrl: '',
    platform: 'YouTube',
    infringingDescription: '',
    originalTitle: '',
    workType: 'sound recording',
    isrc: '',
    copyrightOwner: '',
    capacity: '',
    contactAddress: '',
    contactPhone: '',
    contactEmail: '',
    signature: '',
    confirmed: false,
};

const WORK_TYPES: CopyrightWorkType[] = ['sound recording', 'musical composition', 'sound recording and musical composition', 'other work'];

function buildNotice(form: DMCAForm): string {
    return buildDmcaNotice({
        ownerName: form.copyrightOwner,
        signature: form.signature,
        capacity: form.capacity || undefined,
        address: form.contactAddress,
        phone: form.contactPhone,
        email: form.contactEmail,
        date: new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }),
        platform: form.platform === 'Other' ? undefined : form.platform,
        workTitle: form.originalTitle,
        workType: form.workType,
        identifier: form.isrc ? `ISRC ${form.isrc}` : undefined,
        infringingUrl: form.infringerUrl,
        infringingDescription: form.infringingDescription,
    });
}

export function DMCANoticeGenerator() {
    const { userProfile } = useStore(useShallow(state => ({
        userProfile: state.userProfile
    })));
    const [form, setForm] = useState<DMCAForm>(INITIAL_FORM);
    const [notice, setNotice] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);

    useEffect(() => {
        if (userProfile) {
            // eslint-disable-next-line react-hooks/set-state-in-effect
            setForm(prev => ({
                ...prev,
                copyrightOwner: prev.copyrightOwner || userProfile.displayName || '',
                contactEmail: prev.contactEmail || userProfile.email || '',
                originalTitle: prev.originalTitle || userProfile.brandKit?.releaseDetails?.title || '',
            }));
        }
    }, [userProfile]);

    // Any edit withdraws the confirmation and the generated text, so a signed notice always matches the form.
    const update = <K extends keyof DMCAForm>(key: K, value: DMCAForm[K]) => {
        setNotice(null);
        setForm(prev => ({ ...prev, confirmed: false, [key]: value }));
    };

    const isFormValid = Boolean(form.infringerUrl.trim() && form.originalTitle.trim() && form.copyrightOwner.trim() && form.capacity
        && form.contactAddress.trim() && form.contactPhone.trim() && form.contactEmail.trim() && form.signature.trim() && form.confirmed);

    const handleGenerate = () => {
        if (!isFormValid) return;
        setNotice(buildNotice(form));
    };

    const handleCopy = () => {
        if (!notice) return;
        navigator.clipboard.writeText(notice).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        }).catch((err) => logger.error('Failed to copy DMCA notice to clipboard:', err));
    };

    const handleDownload = () => {
        if (!notice) return;
        const blob = new Blob([notice], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `dmca-notice-${(form.originalTitle || 'notice').replace(/\s+/g, '-').toLowerCase()}.txt`;
        a.click();
        URL.revokeObjectURL(url);
    };

    const inputClass = 'w-full bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2 text-sm text-white placeholder:text-gray-600 focus:outline-none focus:border-blue-500/50 transition-colors';
    const labelClass = 'block text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-1';

    return (
        <div className="space-y-6 pb-6">
            {/* Header */}
            <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg bg-blue-500/20 flex items-center justify-center">
                    <Shield size={16} className="text-blue-400" />
                </div>
                <div>
                    <h2 className="text-base font-black text-white uppercase tracking-tight">DMCA Takedown Generator</h2>
                    <p className="text-[10px] text-gray-500">Generate pre-filled DMCA takedown notices for copyright infringement</p>
                </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Form */}
                <div className="space-y-4 bg-white/[0.02] border border-white/5 rounded-xl p-4">
                    <h3 className="text-xs font-bold text-gray-400 uppercase tracking-widest">Notice Details</h3>

                    {/* Platform */}
                    <div>
                        <label className={labelClass}>Platform</label>
                        <div className="flex flex-wrap gap-1.5">
                            {(['YouTube', 'Spotify', 'SoundCloud', 'TikTok', 'Other'] as Platform[]).map(p => (
                                <button
                                    key={p}
                                    onClick={() => update('platform', p)}
                                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${form.platform === p ? 'bg-blue-500 text-white' : 'bg-white/[0.04] text-gray-400 hover:text-white border border-white/10'}`}
                                >
                                    {p}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Infringer URL */}
                    <div>
                        <label className={labelClass}>Infringing Content URL *</label>
                        <input
                            type="url"
                            value={form.infringerUrl}
                            onChange={e => update('infringerUrl', e.target.value)}
                            placeholder="https://www.youtube.com/watch?v=..."
                            className={inputClass}
                        />
                    </div>

                    {/* Infringing Description */}
                    <div>
                        <label className={labelClass}>Description of Infringing Content</label>
                        <textarea
                            value={form.infringingDescription}
                            onChange={e => update('infringingDescription', e.target.value)}
                            placeholder="Describe how the content infringes your copyright..."
                            rows={3}
                            className={inputClass + ' resize-none'}
                        />
                    </div>

                    {/* Original Work */}
                    <div className="grid grid-cols-2 gap-3">
                        <div>
                            <label className={labelClass}>Original Work Title *</label>
                            <input
                                type="text"
                                value={form.originalTitle}
                                onChange={e => update('originalTitle', e.target.value)}
                                placeholder="My Song Title"
                                className={inputClass}
                            />
                        </div>
                        <div>
                            <label className={labelClass}>ISRC (optional)</label>
                            <input
                                type="text"
                                value={form.isrc}
                                onChange={e => update('isrc', e.target.value)}
                                placeholder="US-ABC-25-00001"
                                className={inputClass}
                            />
                        </div>
                    </div>

                    {/* Copyright Owner */}
                    <div>
                        <label className={labelClass}>Copyright Owner Name *</label>
                        <input
                            type="text"
                            value={form.copyrightOwner}
                            onChange={e => update('copyrightOwner', e.target.value)}
                            placeholder="Your name or company name"
                            className={inputClass}
                        />
                    </div>

                    {/* Contact Email */}
                    <div>
                        <label className={labelClass}>Contact Email *</label>
                        <input
                            type="email"
                            value={form.contactEmail}
                            onChange={e => update('contactEmail', e.target.value)}
                            placeholder="legal@yourdomain.com"
                            className={inputClass}
                        />
                    </div>

                    <div>
                        <label htmlFor="dmca-work-type" className={labelClass}>What was copied *</label>
                        <select id="dmca-work-type" value={form.workType} onChange={e => update('workType', e.target.value as CopyrightWorkType)} className={inputClass}>
                            {WORK_TYPES.map(type => <option key={type} value={type}>{type}</option>)}
                        </select>
                    </div>

                    <div>
                        <label htmlFor="dmca-address" className={labelClass}>Mailing Address *</label>
                        <input id="dmca-address" type="text" value={form.contactAddress} onChange={e => update('contactAddress', e.target.value)} className={inputClass} />
                    </div>

                    <div>
                        <label htmlFor="dmca-phone" className={labelClass}>Telephone *</label>
                        <input id="dmca-phone" type="tel" value={form.contactPhone} onChange={e => update('contactPhone', e.target.value)} className={inputClass} />
                    </div>

                    <div>
                        <label htmlFor="dmca-capacity" className={labelClass}>You are signing as *</label>
                        <select id="dmca-capacity" value={form.capacity} onChange={e => update('capacity', e.target.value as DMCAForm['capacity'])} className={inputClass}>
                            <option value="">Choose one</option>
                            <option value="owner">The owner of the right</option>
                            <option value="agent">An agent authorized by the owner</option>
                        </select>
                    </div>

                    <div>
                        <label htmlFor="dmca-signature" className={labelClass}>Electronic signature: type your full legal name *</label>
                        <input id="dmca-signature" type="text" autoComplete="off" value={form.signature} onChange={e => update('signature', e.target.value)} className={inputClass} />
                    </div>

                    <label className="flex items-start gap-2 text-xs text-gray-300">
                        <input type="checkbox" checked={form.confirmed} onChange={e => update('confirmed', e.target.checked)} className="mt-0.5" />
                        <span>
                            I checked that this use is not licensed and considered whether it is fair use. I intend my typed name to be my signature,
                            and I understand that part of this notice is stated under penalty of perjury.
                        </span>
                    </label>

                    <button
                        onClick={handleGenerate}
                        disabled={!isFormValid}
                        className="w-full py-2.5 bg-white hover:bg-gray-200 disabled:opacity-40 disabled:cursor-not-allowed text-black text-xs font-bold uppercase tracking-widest rounded-lg transition-colors flex items-center justify-center gap-2"
                    >
                        <Shield size={14} />
                        Generate DMCA Notice
                    </button>
                </div>

                {/* Notice Preview */}
                <div className="bg-white/[0.02] border border-white/5 rounded-xl p-4 flex flex-col">
                    <div className="flex items-center justify-between mb-3">
                        <h3 className="text-xs font-bold text-gray-400 uppercase tracking-widest">Notice Preview</h3>
                        {notice && (
                            <div className="flex items-center gap-2">
                                <button
                                    onClick={handleCopy}
                                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] text-xs text-gray-300 transition-colors border border-white/10"
                                >
                                    {copied ? <CheckCircle2 size={12} className="text-green-400" /> : <Copy size={12} />}
                                    {copied ? 'Copied' : 'Copy'}
                                </button>
                                <button
                                    onClick={handleDownload}
                                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-500/20 hover:bg-blue-500/30 text-xs text-blue-300 transition-colors border border-blue-500/20"
                                >
                                    <Download size={12} />
                                    Download
                                </button>
                            </div>
                        )}
                    </div>

                    {notice ? (
                        <div className="flex-1 bg-white/[0.02] rounded-lg border border-white/5 p-4 overflow-y-auto max-h-[500px]">
                            <pre className="text-[11px] text-gray-300 whitespace-pre-wrap font-mono leading-relaxed">
                                {notice}
                            </pre>
                        </div>
                    ) : (
                        <div className="flex-1 flex flex-col items-center justify-center text-center gap-3 py-8">
                            <div className="w-12 h-12 rounded-xl bg-white/[0.02] border border-white/5 flex items-center justify-center">
                                <FileText size={20} className="text-gray-600" />
                            </div>
                            <div>
                                <p className="text-sm font-bold text-gray-500">No notice generated yet</p>
                                <p className="text-xs text-gray-600 mt-1">Fill in the required fields and click "Generate"</p>
                            </div>
                        </div>
                    )}
                </div>
            </div>

            {/* Warning */}
            <div className="flex items-start gap-3 p-3 rounded-xl bg-amber-500/5 border border-amber-500/10">
                <AlertTriangle size={14} className="text-amber-400 flex-shrink-0 mt-0.5" />
                <p className="text-[11px] text-amber-300/70 leading-relaxed">
                    A knowing material misrepresentation in this notice can make you liable for damages and attorney fees under 17 U.S.C. § 512(f).
                    indii does not send it for you. Send it to the service&apos;s designated agent, listed in the{' '}
                    <a href={DMCA_AGENT_DIRECTORY_URL} target="_blank" rel="noopener noreferrer" className="underline">U.S. Copyright Office directory</a>.
                    It covers copyright only, not your voice or likeness. This is not legal advice; have a licensed attorney review it.
                </p>
            </div>
        </div>
    );
}
