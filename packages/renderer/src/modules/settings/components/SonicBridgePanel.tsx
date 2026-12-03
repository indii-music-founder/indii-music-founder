import { useStore } from '@/core/store';
import { useSonicBridge } from '@/hooks/useSonicBridge';

export function SonicBridgePanel() {
    const userId = useStore(state => state.user?.uid);
    return userId ? <FolderWatch key={userId} /> : null;
}

function FolderWatch() {
    const bridge = useSonicBridge();
    if (!bridge.isAvailable) return null;
    return <section aria-label="DAW bounce folder" className="space-y-3 rounded-xl border border-white/10 p-4">
        <h3 className="text-sm font-semibold text-white">DAW bounce folder</h3>
        <p className="text-xs text-gray-400">Shows new audio exports while these settings are open. Upload chosen files from Files when you want to analyze them.</p>
        <div className="flex flex-wrap items-center gap-3">
            <button type="button" disabled={bridge.busy} onClick={() => void bridge.watchFolder()} className="rounded-lg border border-white/20 px-3 py-2 text-sm disabled:opacity-40">Choose folder</button>
            {bridge.watchedPath && <button type="button" disabled={bridge.busy} onClick={() => void bridge.stopWatching()} className="rounded-lg border border-white/20 px-3 py-2 text-sm disabled:opacity-40">Stop watching</button>}
            {bridge.watchedPath && <span className="break-all text-xs text-gray-400">{bridge.watchedPath}</span>}
        </div>
        {bridge.error && <p role="alert" className="text-sm text-red-300">{bridge.error}</p>}
        {bridge.watchedPath && <p role="status" className="text-xs text-gray-400">{bridge.bounces.length} new exports detected</p>}
        {bridge.bounces.length > 0 && <ul aria-label="New audio exports" className="max-h-40 space-y-1 overflow-y-auto text-sm">{bridge.bounces.map(bounce => <li key={bounce.path}>{bounce.name}</li>)}</ul>}
    </section>;
}
