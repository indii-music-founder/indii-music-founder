import { AlertTriangle, FileText, XCircle } from 'lucide-react';
import type { ValidationReport } from '@/types/distribution';

interface QCValidationOutputProps {
    qcResult: ValidationReport | null;
    csvOutput: string | null;
    /** Opens the Authority tab, where ISRCs are configured. */
    onOpenAuthority: () => void;
}

/** Quality Control's metadata validation result and the generated Content ID CSV. */
export function QCValidationOutput({ qcResult, csvOutput, onOpenAuthority }: QCValidationOutputProps) {
    return (
        <div className="bg-white/5 border border-white/10 rounded-2xl p-6 space-y-4 relative overflow-hidden backdrop-blur-sm">
            {!qcResult && !csvOutput ? (
                <div className="h-full flex flex-col items-center justify-center text-zinc-600 space-y-4 min-h-[300px]">
                    <div className="p-4 rounded-full bg-white/5">
                        <FileText className="w-8 h-8 opacity-20" />
                    </div>
                    <p className="text-sm font-medium">Awaiting Validation/Generation</p>
                </div>
            ) : (
                <div className="space-y-4 animate-in fade-in slide-in-from-bottom-4 duration-500">
                    {qcResult && (
                        <div className="space-y-4">
                            <div className="flex items-center justify-between border-b border-white/5 pb-4">
                                <span
                                    data-testid={qcResult.valid ? "qc-passed-badge" : "qc-failed-badge"}
                                    className={`px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider ${
                                        qcResult.valid
                                            ? 'bg-dept-licensing/10 text-dept-licensing border border-dept-licensing/20'
                                            : 'bg-dept-marketing/10 text-dept-marketing border border-dept-marketing/20'
                                    }`}
                                >
                                    {qcResult.valid ? 'PASSED' : 'FAILED'}
                                </span>
                                <span className="text-xs text-gray-500">{qcResult.summary}</span>
                            </div>

                            {qcResult.errors.length > 0 && (
                                <div className="space-y-2">
                                    <span className="text-xs font-bold text-dept-marketing uppercase tracking-widest">Errors</span>
                                    {qcResult.errors.map((err, i) => (
                                        <div key={i} className="flex flex-col gap-2 p-3 bg-dept-marketing/10 border border-dept-marketing/20 rounded-lg">
                                            <div className="flex items-start gap-2">
                                                <XCircle className="w-4 h-4 text-dept-marketing mt-0.5 flex-shrink-0" />
                                                <span className="text-xs text-dept-marketing/80">{err}</span>
                                            </div>
                                            {err.toLowerCase().includes('isrc') && (
                                                <button
                                                    type="button"
                                                    data-testid="qc-resolve-isrc-authority-btn"
                                                    onClick={onOpenAuthority}
                                                    className="self-start text-[10px] font-bold text-dept-distribution hover:underline uppercase tracking-wider flex items-center gap-1 ml-6"
                                                >
                                                    Configure Authority & Auto-Generate ISRCs →
                                                </button>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            )}

                            {(qcResult.warnings?.length ?? 0) > 0 && (
                                <div className="space-y-2">
                                    <span className="text-xs font-bold text-dept-royalties uppercase tracking-widest">Warnings</span>
                                    {qcResult.warnings?.map((warn, i) => (
                                        <div key={i} className="flex items-start gap-2 p-3 bg-dept-royalties/10 border border-dept-royalties/20 rounded-lg">
                                            <AlertTriangle className="w-4 h-4 text-dept-royalties mt-0.5 flex-shrink-0" />
                                            <span className="text-xs text-dept-royalties/80">{warn}</span>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}

                    {csvOutput && (
                        <div className="space-y-3">
                            <div className="flex items-center justify-between">
                                <span className="text-xs font-bold text-dept-marketing uppercase tracking-widest">YouTube Content ID CSV</span>
                                <button
                                    data-testid="qc-copy-cid"
                                    onClick={() => navigator.clipboard.writeText(csvOutput)}
                                    className="text-xs text-gray-500 hover:text-white transition-colors cursor-pointer"
                                >
                                    Copy
                                </button>
                            </div>
                            <pre
                                data-testid="qc-cid-output"
                                className="p-4 bg-black/40 rounded-lg overflow-x-auto text-xs text-dept-licensing font-mono max-h-48 overflow-y-auto custom-scrollbar"
                            >
                                {csvOutput}
                            </pre>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
