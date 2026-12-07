import { motion } from 'motion/react';
import { Download, Monitor, Apple, Command, type LucideIcon } from 'lucide-react';
import { getColorForModule } from '@/core/theme/moduleColors';
import { useStore } from '@/core/store';

/** Only list a build as available when the release pipeline publishes it (electron-builder `mac` is arm64 only). */
const PLATFORMS: { name: string; detail: string; icon: LucideIcon; available: boolean }[] = [
    { name: 'macOS', detail: 'Apple Silicon', icon: Apple, available: true },
    { name: 'Windows', detail: 'Windows 10 / 11', icon: Monitor, available: false },
    { name: 'Linux', detail: 'AppImage / .deb', icon: Command, available: false },
];

export default function DownloadHub() {
    const moduleColor = getColorForModule('settings');
    const setModule = useStore((state) => state.setModule);
    const card = 'flex flex-col items-center justify-center gap-3 p-4 rounded-xl bg-white/[0.02] border border-white/10';
    return (
        <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className={`mt-6 rounded-2xl overflow-hidden border ${moduleColor.border}/20 bg-linear-to-br from-black/40 to-black/80`}
        >
            <div className={`flex items-center gap-3 px-5 py-4 ${moduleColor.bg} border-b ${moduleColor.border}/20`}>
                <div className={`p-2 ${moduleColor.bg} rounded-xl border ${moduleColor.border}/30`}>
                    <Monitor size={18} className={moduleColor.text} />
                </div>
                <div>
                    <h3 className="text-white text-sm font-bold tracking-wide">indii Studio Desktop</h3>
                    <p className={`${moduleColor.text}/70 text-xs mt-0.5`}>Offline access and local compute</p>
                </div>
            </div>

            <div className="p-5 space-y-4">
                <p className="text-sm text-slate-300">
                    Download the native desktop application to leverage local compute, offline audio processing, and direct SFTP distribution.
                </p>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2">
                    {PLATFORMS.map(({ name, detail, icon: Icon, available }) => {
                        const label = (
                            <>
                                <Icon size={24} className={available ? 'text-slate-300 group-hover:text-white transition-colors' : 'text-slate-600'} />
                                <div className="text-center">
                                    <span className={`block text-xs font-semibold ${available ? 'text-slate-200 group-hover:text-white' : 'text-slate-400'}`}>{name}</span>
                                    <span className="block text-[10px] text-slate-500 font-mono mt-1">{detail}</span>
                                </div>
                            </>
                        );
                        return available ? (
                            // Installers are served by the Founders portal (signed, founder-gated links), not a public release page.
                            <button
                                type="button"
                                key={name}
                                onClick={() => setModule('founders-portal')}
                                className={`group ${card} hover:bg-white/[0.04] hover:${moduleColor.border}/30 transition-all`}
                            >
                                {label}
                                <div className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg ${moduleColor.bg} ${moduleColor.text} text-[10px] font-bold uppercase tracking-wider group-hover:bg-white/10 transition-colors`}>
                                    <Download size={12} />
                                    <span>Download</span>
                                </div>
                            </button>
                        ) : (
                            <div key={name} className={card}>
                                {label}
                                <span className="px-3 py-1.5 text-[10px] text-slate-500">Not available yet</span>
                            </div>
                        );
                    })}
                </div>
            </div>
        </motion.div>
    );
}
