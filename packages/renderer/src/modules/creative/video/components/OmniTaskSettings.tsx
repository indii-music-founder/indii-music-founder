import { OMNI_TASKS, type OmniResolution, type OmniTask } from '@/modules/creative/video/omniWorkflowModel';

interface OmniTaskSettingsProps {
    omniTask: OmniTask;
    setOmniTask: (task: OmniTask) => void;
    taskDescription: string;
    /** A stored Omni result can be edited or extended. */
    hasPreviousInteraction: boolean;
    omniResolution: OmniResolution;
    setOmniResolution: (resolution: OmniResolution) => void;
}

/** Omni's generation mode and output resolution pickers. */
export function OmniTaskSettings({ omniTask, setOmniTask, taskDescription, hasPreviousInteraction, omniResolution, setOmniResolution }: OmniTaskSettingsProps) {
    return (
        <>
            <div className="space-y-2">
                <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest font-mono">
                    Generation mode
                </label>
                <select
                    aria-label="Omni generation mode"
                    value={omniTask}
                    onChange={(event) => setOmniTask(event.target.value as OmniTask)}
                    className="w-full bg-black/60 text-[10px] p-2.5 rounded-lg border border-white/10 outline-none text-gray-200 font-mono focus:border-green-500/50"
                >
                    {OMNI_TASKS.map(task => (
                        <option key={task.value} value={task.value}>{task.label}</option>
                    ))}
                </select>
                <p className="text-[9px] text-gray-500 leading-relaxed">{taskDescription}</p>
                {hasPreviousInteraction && (omniTask === 'edit' || omniTask === 'extend') && (
                    <p className="text-[9px] text-emerald-400 font-mono">
                        {omniTask === 'extend' ? 'Extending' : 'Continuing'} the last stored Omni interaction.
                    </p>
                )}
            </div>

            <div className="space-y-2">
                <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest font-mono">
                    Output resolution
                </label>
                <div className="grid grid-cols-4 gap-1">
                    {(['360p', '720p', '1080p', '4k'] as const).map(resolution => (
                        <button
                            key={resolution}
                            type="button"
                            onClick={() => setOmniResolution(resolution)}
                            className={`rounded border px-1 py-2 text-[9px] font-bold uppercase ${omniResolution === resolution ? 'border-green-400/50 bg-green-500/15 text-green-300' : 'border-white/10 bg-black/40 text-gray-500'}`}
                        >
                            {resolution}
                        </button>
                    ))}
                </div>
                <p className="text-[9px] text-gray-500">360p drafts use fewer credits; 1080p and 4K use model upscaling.</p>
            </div>
        </>
    );
}
