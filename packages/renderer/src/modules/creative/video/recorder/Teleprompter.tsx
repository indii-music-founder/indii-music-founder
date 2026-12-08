/** Teleprompter overlay: scrolls the current scene's script while recording (ISSUE-1837). */
import React, { useEffect, useRef, useState } from 'react';

import { scriptScenes } from '@/modules/creative/video/recorder/script';

export function Teleprompter({ script, scene, running }: { script: string; scene: string; running: boolean }) {
    const [wordsPerMinute, setWordsPerMinute] = useState(140);
    const box = useRef<HTMLDivElement | null>(null);
    const scenes = scriptScenes(script);
    const text = scenes.find(s => s.title === scene)?.text ?? scenes[0]?.text ?? '';

    useEffect(() => {
        if (!running || !box.current) return;
        const element = box.current;
        element.scrollTop = 0;
        const words = Math.max(1, text.split(/\s+/).length);
        const totalSeconds = (words / wordsPerMinute) * 60;
        const startedAt = performance.now();
        let frame = 0;
        const tick = () => {
            const progress = Math.min(1, (performance.now() - startedAt) / 1000 / totalSeconds);
            element.scrollTop = progress * (element.scrollHeight - element.clientHeight);
            if (progress < 1) frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [running, text, wordsPerMinute]);

    return (
        <div className="absolute inset-x-0 top-0 flex h-1/2 flex-col bg-black/70">
            <div ref={box} className="flex-1 overflow-y-auto px-3 py-2 text-center text-base font-semibold leading-snug text-white" aria-label="Teleprompter">
                {text || <span className="text-xs font-normal text-neutral-400">Write a script below to show it here.</span>}
                <div style={{ height: '60%' }} />
            </div>
            <label className="flex items-center gap-2 px-3 pb-1 text-[10px] text-neutral-300">Speed
                <input type="range" min={80} max={220} value={wordsPerMinute} onChange={e => setWordsPerMinute(Number(e.target.value))} aria-label="Teleprompter speed in words per minute" />
                {wordsPerMinute} wpm
            </label>
        </div>
    );
}
