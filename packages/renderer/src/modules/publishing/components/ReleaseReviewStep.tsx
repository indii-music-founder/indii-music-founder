import { AlertCircle, Globe, Music, ShieldCheck, Sparkles, Upload } from 'lucide-react';
import type { UseDDEXReleaseReturn } from '@/modules/publishing/hooks/useDDEXRelease';

interface ReleaseReviewStepProps {
  metadata: UseDDEXReleaseReturn['metadata'];
  assets: UseDDEXReleaseReturn['assets'];
  validationErrors: UseDDEXReleaseReturn['validationErrors'];
  /** DSP pre-flight on this release (ISSUE-1815). Its blocking errors are already in `validationErrors`. */
  preflight?: UseDDEXReleaseReturn['preflight'];
  /** The selected distributors' names, comma-separated. */
  distributorNames: string;
}

/** The Release Wizard's review step: validation errors and a summary of the release before it is submitted. */
export function ReleaseReviewStep({ metadata, assets, validationErrors, preflight, distributorNames }: ReleaseReviewStepProps) {
  return (
  <div className="space-y-4">
    {/* Validation Errors */}
    {validationErrors.length > 0 && (
      <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-3">
        <div className="flex gap-3">
          <AlertCircle className="text-red-400 flex-shrink-0" size={16} />
          <div>
            <h4 className="text-xs font-black uppercase tracking-widest text-red-400 mb-2">Please fix the following issues:</h4>
            <ul className="text-xs text-red-300/70 list-disc list-inside space-y-1">
              {validationErrors.map((error, i) => (
                <li key={i}>{error}</li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    )}

    {/* DSP pre-flight (ISSUE-1815) */}
    {preflight && (
      <section
        aria-label="Release pre-flight"
        data-testid="release-preflight"
        className="bg-white/[0.03] border border-white/10 rounded-xl p-3"
      >
        <h4 className="text-xs font-black uppercase tracking-widest text-white mb-1 flex items-center gap-2">
          <ShieldCheck size={14} /> Release pre-flight
        </h4>
        <p className="text-xs text-gray-400" data-testid="release-preflight-summary">
          {preflight.checksPassed} of {preflight.totalChecks} store checks passed
          {preflight.errors.length > 0
            ? ` · ${preflight.errors.length} must be fixed`
            : preflight.warnings.length > 0 ? ' · nothing blocks submission' : ''}
        </p>
        {preflight.warnings.length > 0 && (
          <ul className="mt-2 text-xs text-amber-300/80 list-disc list-inside space-y-1" data-testid="release-preflight-warnings">
            {preflight.warnings.map(item => (
              <li key={item.id}>{item.message}</li>
            ))}
          </ul>
        )}
      </section>
    )}

    {/* Summary Cards */}
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      {/* Metadata Summary */}
      <div className="bg-white/[0.03] border border-white/10 rounded-xl p-3">
        <h4 className="text-xs font-black uppercase tracking-widest text-white mb-3 flex items-center gap-2">
          <Music size={14} /> Track Details
        </h4>
        <dl className="space-y-2 text-xs">
          <div className="flex justify-between">
            <dt className="text-gray-400">Title</dt>
            <dd className="text-white">{metadata.trackTitle || '-'}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-gray-400">Artist</dt>
            <dd className="text-white">{metadata.artistName || '-'}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-gray-400">Genre</dt>
            <dd className="text-white">{metadata.genre || '-'}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-gray-400">Release Date</dt>
            <dd className="text-white">{metadata.releaseDate || '-'}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-gray-400">Label</dt>
            <dd className="text-white">{metadata.labelName || '-'}</dd>
          </div>
          {metadata.bpm && (
            <div className="flex justify-between">
              <dt className="text-gray-400">BPM</dt>
              <dd className="text-white">{metadata.bpm}</dd>
            </div>
          )}
          {metadata.key && (
            <div className="flex justify-between">
              <dt className="text-gray-400">Key</dt>
              <dd className="text-white">{metadata.key}</dd>
            </div>
          )}
          {metadata.energy && (
            <div className="flex justify-between">
              <dt className="text-gray-400">Energy</dt>
              <dd className="text-white capitalize">{metadata.energy}</dd>
            </div>
          )}
        </dl>
      </div>

      {/* Assets Summary */}
      <div className="bg-white/[0.03] border border-white/10 rounded-xl p-3">
        <h4 className="text-xs font-black uppercase tracking-widest text-white mb-3 flex items-center gap-2">
          <Upload size={14} /> Assets
        </h4>
        <dl className="space-y-3 text-xs">
          <div className="flex items-center gap-3">
            <div className={`w-8 h-8 rounded shrink-0 flex items-center justify-center ${assets.audioFile ? 'bg-dept-publishing/15 text-dept-publishing' : 'bg-red-500/20 text-red-400'}`}>
              <Music size={16} />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-gray-400 text-xs">Audio File</p>
              <p className="text-white truncate">{assets.audioFile ? `${assets.audioFile.format.toUpperCase()} • ${(assets.audioFile.sizeBytes / (1024 * 1024)).toFixed(2)} MB` : 'Missing'}</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <div className={`w-8 h-8 rounded shrink-0 overflow-hidden ${assets.coverArt ? 'bg-dept-publishing/15' : 'bg-red-500/20 text-red-400'}`}>
              {assets.coverArt ? (
                <img src={assets.coverArt.url} alt="Cover Preview" className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full flex items-center justify-center">
                  <Music size={16} />
                </div>
              )}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-gray-400 text-xs">Cover Art</p>
              <p className="text-white truncate">{assets.coverArt ? `${assets.coverArt.width}x${assets.coverArt.height} • ${(assets.coverArt.sizeBytes / (1024 * 1024)).toFixed(2)} MB` : 'Missing'}</p>
            </div>
          </div>
        </dl>
      </div>

      {/* Distribution Summary */}
      <div className="bg-white/[0.03] border border-white/10 rounded-xl p-3">
        <h4 className="text-xs font-black uppercase tracking-widest text-white mb-3 flex items-center gap-2">
          <Globe size={14} /> Distribution
        </h4>
        <dl className="space-y-2 text-xs">
          <div>
            <dt className="text-gray-400 mb-1">Distributors</dt>
            <dd className="text-white">
              {distributorNames || '-'}
            </dd>
          </div>
          <div>
            <dt className="text-gray-400 mb-1">Territories</dt>
            <dd className="text-white">{metadata.territories?.join(', ') || '-'}</dd>
          </div>
          <div>
            <dt className="text-gray-400 mb-1">Channels</dt>
            <dd className="text-white capitalize">
              {metadata.distributionChannels?.join(', ') || '-'}
            </dd>
          </div>
          <div>
            <dt className="text-gray-400 mb-1">Content ID</dt>
            <dd className="text-white">
              {metadata.youtubeContentIdOptIn ? `Enabled (${metadata.youtubeContentIdPolicy})` : 'Disabled'}
            </dd>
          </div>
        </dl>
      </div>
    </div>

    {/* Autonomous Disclosure Summary */}
    {(metadata.aiGeneratedContent?.isFullyAIGenerated || metadata.aiGeneratedContent?.isPartiallyAIGenerated) && (
      <div className="bg-amber-500/5 border border-amber-500/20 rounded-xl p-3">
        <h4 className="text-xs font-black uppercase tracking-widest text-amber-400 mb-2 flex items-center gap-2">
          <Sparkles size={14} /> AI Content Disclosure
        </h4>
        <p className="text-xs text-gray-300">
          {metadata.aiGeneratedContent.isFullyAIGenerated
            ? 'This release is fully AI-generated'
            : 'This release contains AI-generated elements'
          }
          {metadata.aiGeneratedContent.aiToolsUsed?.length
            ? ` using ${metadata.aiGeneratedContent.aiToolsUsed.join(', ')}`
            : ''
          }.
        </p>
      </div>
    )}
  </div>
  );
}
