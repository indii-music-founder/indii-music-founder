import { ChevronRight, Scale } from 'lucide-react';
import { BRANDING } from '@/core/config/branding';

/**
 * Find Counsel (ISSUE-1778).
 *
 * indii lists no attorneys today: there is no partner, no directory and no
 * booking page. These two pieces say so, and say what a person can do instead.
 * Add a listing here only when a named attorney has agreed to it and the page
 * the button opens exists.
 */

const COUNSEL_LISTING_EMAIL = BRANDING.support.legal;

/** Sidebar card: one line of truth and a way to the Counsel tab. */
export function CounselCard({ onFindCounsel }: { onFindCounsel: () => void }) {
    return (
        <div className="rounded-xl bg-white/[0.02] border border-white/5 p-3 space-y-2" data-testid="counsel-card">
            <h3 className="text-[10px] font-bold text-gray-500 uppercase tracking-widest px-1">Find Counsel</h3>
            <p className="text-xs text-gray-400 px-1">No attorneys are listed in indii yet.</p>
            <button
                type="button"
                onClick={onFindCounsel}
                className="w-full py-1.5 text-[10px] text-gray-300 hover:text-white transition-colors flex items-center justify-center gap-1 rounded-lg bg-white/5 hover:bg-white/10"
            >
                How to find an attorney <ChevronRight size={10} aria-hidden="true" />
            </button>
        </div>
    );
}

/** Counsel tab: an honest empty state. */
export function FindCounselPanel() {
    return (
        <div className="max-w-xl mx-auto space-y-4" data-testid="find-counsel-panel">
            <div className="rounded-xl bg-white/[0.02] border border-white/5 p-5">
                <div className="flex items-start gap-3">
                    <div className="w-9 h-9 rounded-lg bg-white/5 flex items-center justify-center shrink-0">
                        <Scale size={16} className="text-gray-400" aria-hidden="true" />
                    </div>
                    <div className="space-y-2">
                        <h2 className="text-sm font-bold text-white">No attorneys are listed yet</h2>
                        <p className="text-xs text-gray-400 leading-relaxed">
                            indii has no partner attorney and no directory today, so there is nobody to book from this screen.
                        </p>
                        <p className="text-xs text-gray-400 leading-relaxed">
                            Until there is, the lawyer referral service of your state or local bar association can point you to
                            an entertainment attorney. Bring your contract and the review from the Analyze tab; the review is
                            information for that conversation, never a replacement for it.
                        </p>
                    </div>
                </div>
            </div>

            <p className="text-center text-[10px] text-gray-500">
                Attorneys who want to be listed can write to{' '}
                <a href={`mailto:${COUNSEL_LISTING_EMAIL}?subject=Attorney%20listing`} className="text-blue-400 hover:underline">
                    {COUNSEL_LISTING_EMAIL}
                </a>
                .
            </p>
        </div>
    );
}
