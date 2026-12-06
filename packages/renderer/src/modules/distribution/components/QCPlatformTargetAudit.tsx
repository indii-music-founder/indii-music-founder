import { Activity, AlertTriangle, CheckCircle2, Target, Waves, XCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';

interface QCPlatformTargetAuditProps {
    audit: { integratedLoudness: number; peakLevel: number };
    /** Measured on this device only: show estimates, never a platform verdict. */
    localOnly: boolean;
}

/** Quality Control's loudness and true-peak readout against streaming platform targets. */
export function QCPlatformTargetAudit({ audit, localOnly }: QCPlatformTargetAuditProps) {
    return (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
            {localOnly && (
                <p className="md:col-span-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-amber-100" role="note" data-testid="local-qc-advisory-only">
                    Local loudness and peak values are rough estimates, not platform compliance measurements. Reference targets below do not indicate approval, rejection, or expected DSP treatment.
                </p>
            )}
            {/* Integrated Loudness */}
            <div className="bg-white/5 glass-panel rounded-2xl p-6 border border-white/10 flex flex-col relative overflow-hidden">
                <div className="absolute top-0 right-0 p-6 opacity-5">
                    <Waves size={100} />
                </div>
                <div className="flex items-center gap-2 text-muted-foreground mb-4">
                    <Target size={16} className="text-dept-publishing" />
                    <span className="text-xs font-bold uppercase tracking-wider">Integrated Loudness (Estimated LUFS)</span>
                </div>
                <div className="flex items-end gap-3 mb-4">
                    <span className="text-2xl font-mono text-white tracking-tighter">
                        {audit.integratedLoudness.toFixed(1)}
                    </span>
                    <span className="text-base text-white/50 pb-0.5">LUFS</span>
                </div>
                <div className="space-y-2 mt-auto text-xs">
                    <div className="flex items-center justify-between p-2.5 rounded-lg bg-white/5">
                        <span className="text-white font-medium">Spotify Target (-14 LUFS)</span>
                        {localOnly ? (
                            <Badge variant="outline" data-testid="local-loudness-estimate-only">Estimate only</Badge>
                        ) : audit.integratedLoudness > -12 ? (
                            <Badge variant="destructive" className="flex items-center gap-1"><XCircle size={12} /> Penalized</Badge>
                        ) : audit.integratedLoudness < -16 ? (
                            <Badge variant="outline" className="text-yellow-400 border-yellow-400/30">Too Quiet</Badge>
                        ) : (
                            <Badge className="bg-green-500/20 text-green-400 border border-green-500/30 flex items-center gap-1"><CheckCircle2 size={12} /> Optimal</Badge>
                        )}
                    </div>
                    <div className="flex items-center justify-between p-2.5 rounded-lg bg-white/5">
                        <span className="text-white font-medium">Apple Music Target (-16 LUFS)</span>
                        {localOnly ? (
                            <Badge variant="outline" data-testid="local-loudness-estimate-only">Estimate only</Badge>
                        ) : audit.integratedLoudness > -14 ? (
                            <Badge variant="destructive" className="flex items-center gap-1"><XCircle size={12} /> Penalized</Badge>
                        ) : audit.integratedLoudness < -18 ? (
                            <Badge variant="outline" className="text-yellow-400 border-yellow-400/30">Too Quiet</Badge>
                        ) : (
                            <Badge className="bg-green-500/20 text-green-400 border border-green-500/30 flex items-center gap-1"><CheckCircle2 size={12} /> Optimal</Badge>
                        )}
                    </div>
                </div>
            </div>

            {/* True Peak */}
            <div className="bg-white/5 glass-panel rounded-2xl p-6 border border-white/10 flex flex-col relative overflow-hidden">
                <div className="absolute top-0 right-0 p-6 opacity-5">
                    <Activity size={100} />
                </div>
                <div className="flex items-center gap-2 text-muted-foreground mb-4">
                    <Activity size={16} className="text-dept-publishing" />
                    <span className="text-xs font-bold uppercase tracking-wider">True Peak (Approximation)</span>
                </div>
                <div className="flex items-end gap-3 mb-4">
                    <span className="text-2xl font-mono text-white tracking-tighter">
                        {audit.peakLevel.toFixed(2)}
                    </span>
                    <span className="text-base text-white/50 pb-0.5">dBTP</span>
                </div>
                <div className="space-y-2 mt-auto text-xs">
                    <div className="flex items-center justify-between p-2.5 rounded-lg bg-white/5">
                        <span className="text-white font-medium">DSP Target (-1.0 dBTP max)</span>
                        {localOnly ? (
                            <Badge variant="outline" data-testid="local-peak-estimate-only">Estimate only</Badge>
                        ) : audit.peakLevel > -0.5 ? (
                            <Badge variant="destructive" className="flex items-center gap-1"><AlertTriangle size={12} /> Clipping Risk</Badge>
                        ) : (
                            <Badge className="bg-green-500/20 text-green-400 border border-green-500/30 flex items-center gap-1"><CheckCircle2 size={12} /> Optimal</Badge>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
