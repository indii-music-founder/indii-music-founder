import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Sparkles } from 'lucide-react';
import type { ExtendedGoldenMetadata } from '@/services/metadata/types';

export function parseAiTools(text: string): string[] {
  return text.split(',').map(part => part.trim()).filter(Boolean);
}

function AiToolsField({ id, tools, placeholder, onChange }: {
  id: string;
  tools: string[] | undefined;
  placeholder?: string;
  onChange: (tools: string[]) => void;
}) {
  const [text, setText] = useState(() => (tools ?? []).join(', '));
  return (
    <input
      id={id}
      type="text"
      value={text}
      onChange={e => { setText(e.target.value); onChange(parseAiTools(e.target.value)); }}
      placeholder={placeholder}
      className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm text-white placeholder:text-gray-600 focus:outline-none focus:border-dept-publishing/50 transition-colors"
    />
  );
}

export function ReleaseDisclosureStep({ metadata, updateMetadata }: {
  metadata: Partial<ExtendedGoldenMetadata>;
  updateMetadata: (updates: Partial<ExtendedGoldenMetadata>) => void;
}) {
  const { t } = useTranslation();
  const toolsId = useId();
  const contributionId = useId();
  return (
    <div className="space-y-4">
      <div className="bg-amber-500/10 border border-amber-500/20 rounded-xl p-3 mb-4">
        <div className="flex gap-3">
          <Sparkles className="text-amber-400 flex-shrink-0 mt-0.5" size={16} />
          <div>
            <h4 className="text-xs font-black uppercase tracking-widest text-amber-400 mb-1">AI Content Disclosure</h4>
            <p className="text-xs text-amber-300/80">
              State accurately how AI was used to make this recording. Your answer is recorded with the release
              as your statement. Stores may reject or remove a release if it is wrong.
            </p>
          </div>
        </div>
      </div>

      <div className="space-y-4" role="radiogroup" aria-label="How this recording was made">
        <label className="flex items-center gap-3 p-3 bg-white/[0.03] rounded-xl border border-white/10 cursor-pointer">
          <input type="radio" name="recording-creation" checked={metadata.aiGeneratedContent?.isFullyAIGenerated === false && metadata.aiGeneratedContent?.isPartiallyAIGenerated === false}
            onChange={() => updateMetadata({ aiGeneratedContent: { isFullyAIGenerated: false, isPartiallyAIGenerated: false } })} />
          <span className="text-white text-xs font-bold">People made this recording without generated elements</span>
        </label>
        <label className="flex items-center gap-3 p-3 bg-white/[0.03] rounded-xl border border-white/10 cursor-pointer hover:border-white/20 transition-colors">
          <input
            type="radio"
            name="recording-creation"
            checked={metadata.aiGeneratedContent?.isFullyAIGenerated || false}
            onChange={() => updateMetadata({
              aiGeneratedContent: {
                ...metadata.aiGeneratedContent,
                isFullyAIGenerated: true,
                isPartiallyAIGenerated: false
              } as ExtendedGoldenMetadata['aiGeneratedContent']
            })}
            className="w-4 h-4 rounded bg-white/5 border-white/20 text-dept-publishing focus:ring-dept-publishing/50"
          />
          <div>
            <span className="text-white text-xs font-bold">Fully AI-Generated</span>
            <p className="text-xs text-gray-400">AI generated the whole recording. indii.music does not distribute these recordings</p>
          </div>
        </label>

        <label className="flex items-center gap-3 p-3 bg-white/[0.03] rounded-xl border border-white/10 cursor-pointer hover:border-white/20 transition-colors">
          <input
            type="radio"
            name="recording-creation"
            checked={metadata.aiGeneratedContent?.isPartiallyAIGenerated || false}
            onChange={() => updateMetadata({
              aiGeneratedContent: {
                ...metadata.aiGeneratedContent,
                isPartiallyAIGenerated: true,
                isFullyAIGenerated: false
              } as ExtendedGoldenMetadata['aiGeneratedContent']
            })}
            className="w-4 h-4 rounded bg-white/5 border-white/20 text-dept-publishing focus:ring-dept-publishing/50"
          />
          <div>
            <span className="text-white text-xs font-bold">Partially AI-Generated</span>
            <p className="text-xs text-gray-400">AI generated part of the vocals, instruments, lyrics, or composition, and people made the rest</p>
          </div>
        </label>
      </div>

      {(metadata.aiGeneratedContent?.isFullyAIGenerated || metadata.aiGeneratedContent?.isPartiallyAIGenerated) && (
        <div className="space-y-4 mt-6">
          <div>
            <label htmlFor={toolsId} className="block text-[10px] font-black text-gray-500 uppercase tracking-widest mb-1.5">
              AI Tools Used
            </label>
            <AiToolsField
              id={toolsId}
              tools={metadata.aiGeneratedContent?.aiToolsUsed}
              placeholder={t('publishing.hints.ai_tools_example')}
              onChange={aiToolsUsed => updateMetadata({
                aiGeneratedContent: {
                  ...metadata.aiGeneratedContent,
                  aiToolsUsed
                } as ExtendedGoldenMetadata['aiGeneratedContent']
              })}
            />
            <p className="text-xs text-gray-500 mt-1">Separate multiple tools with commas</p>
          </div>

          <div>
            <label htmlFor={contributionId} className="block text-[10px] font-black text-gray-500 uppercase tracking-widest mb-1.5">
              Human Contribution Description
            </label>
            <textarea
              id={contributionId}
              value={metadata.aiGeneratedContent?.humanContribution || ''}
              onChange={event => updateMetadata({
                aiGeneratedContent: {
                  ...metadata.aiGeneratedContent,
                  humanContribution: event.target.value
                } as ExtendedGoldenMetadata['aiGeneratedContent']
              })}
              placeholder={t('publishing.hints.human_input_desc')}
              rows={3}
              className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm text-white placeholder:text-gray-600 focus:outline-none focus:border-dept-publishing/50 transition-colors resize-none"
            />
          </div>
        </div>
      )}
    </div>
  );

}
