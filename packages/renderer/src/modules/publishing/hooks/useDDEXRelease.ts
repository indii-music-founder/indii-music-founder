/**
 * useDDEXRelease Hook
 * Manages state for DDEX release creation workflow
 */

import { validateReleaseDisclosure } from '@/services/distribution/releaseDisclosure';
import { useState, useCallback, useMemo, useEffect } from 'react';
import { collection, addDoc, updateDoc, doc, serverTimestamp } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '@/services/firebase';
import { useStore } from '@/core/store';
import { useShallow } from 'zustand/react/shallow';
import { INGESTION_CONFIG } from '@/core/config/ingestion';
import { masterAudioService } from '@/services/audio/MasterAudioService';
import { resolveReleaseWorkspace } from '@/services/distribution/releaseWorkspace';
import { canonicalCoverArtService } from '@/services/distribution/CanonicalCoverArtService';
import { resolveStorageUrl } from '@/services/storage/resolveStorageUrl';
import { agentService } from '@/services/agent/AgentService';
import { SubmitStepTimeoutError, withStepDeadline } from '@/modules/publishing/hooks/submitDeadline';
import type { ExtendedGoldenMetadata, DDEXReleaseRecord } from '@/services/metadata/types';
import type { DistributorId, ReleaseAssets } from '@/services/distribution/types/distributor';
import { logger } from '@/utils/logger';
import { DEFAULT_PROJECT_ID } from '@/core/constants';
import { validateImageForDistributor } from '@/services/onboarding/DistributorContext';
import { measureReleaseAudio, sha256Hex, validateReleaseAudio } from '@/modules/publishing/hooks/releaseAssetValidation';
import { sendReleaseToDistributors, type DistributorSendOutcome } from '@/modules/publishing/services/sendReleaseToDistributors';
import { preflightBlockingErrors, runReleasePreflight } from '@/modules/publishing/hooks/releasePreflight';
import { IdentifierService } from '@/services/identity/IdentifierService';
import type { PreFlightValidationResult } from '@/services/distribution/MetadataValidationService';

// Map display names from onboarding to DistributorId
const DISTRIBUTOR_NAME_MAP: Record<string, DistributorId> = {
  'distrokid': 'distrokid',
  'tunecore': 'tunecore',
  'cd baby': 'cdbaby',
  'cdbaby': 'cdbaby',
  'symphonic': 'symphonic',
  'ditto': 'ditto',
  'ditto music': 'ditto',
  'unitedmasters': 'unitedmasters',
  'united masters': 'unitedmasters',
  'awal': 'awal',
  'amuse': 'amuse'
};

/** Names for the distributors indii has no adapter for; the others name themselves. */
const DISTRIBUTOR_DISPLAY_NAMES: Partial<Record<DistributorId, string>> = {
  ditto: 'Ditto Music',
  amuse: 'Amuse',
  awal: 'AWAL',
};

// Audio format type matching DDEXReleaseRecord
type AudioFormat = 'wav' | 'flac' | 'mp3';

// Wizard steps
export type WizardStep =
  | 'metadata'
  | 'distribution'
  | 'ai_disclosure'
  | 'assets'
  | 'harness'
  | 'review'
  | 'submitting'
  | 'complete';

// Initial extended metadata
// Factory, not a module constant: INGESTION_CONFIG getters throw when the
// ingestion env vars are absent (fail-closed by design), so they must not be
// read at import time or the whole app dies at boot instead of at wizard use.
const createInitialExtendedMetadata = (): Partial<ExtendedGoldenMetadata> => ({
  trackTitle: '',
  artistName: '',
  isrc: '',
  explicit: false,
  genre: '',
  splits: [],
  pro: 'None',
  publisher: 'Self-Published',
  containsSamples: false,
  samples: [],
  isGolden: false,
  releaseType: 'Single',
  releaseDate: new Date().toISOString().split('T')[0],
  territories: ['Worldwide'],
  distributionChannels: ['streaming', 'download'],
  labelName: INGESTION_CONFIG.ENTITY_NAME,
  dpid: INGESTION_CONFIG.SYSTEM_IDENTIFIER,
});

// Initial assets
const INITIAL_ASSETS: Partial<ReleaseAssets> = {
  audioFile: undefined,
  coverArt: undefined
};

export interface UseDDEXReleaseReturn {
  // Current step
  currentStep: WizardStep;
  setCurrentStep: (step: WizardStep) => void;

  // Metadata
  metadata: Partial<ExtendedGoldenMetadata>;
  updateMetadata: (updates: Partial<ExtendedGoldenMetadata>) => void;

  // Distributors
  selectedDistributors: DistributorId[];
  toggleDistributor: (id: DistributorId) => void;

  // Assets
  assets: Partial<ReleaseAssets>;
  updateAssets: (updates: Partial<ReleaseAssets>) => void;
  uploadAsset: (type: 'audio' | 'cover', file: File) => Promise<string>;
  /** Content-address an already-created image URL as release cover art (no file round-trip). */
  uploadCoverByUrl: (sourceUrl: string) => Promise<string>;
  uploadProgress: { audio: number; cover: number };

  // Validation
  isStepValid: (step: WizardStep) => boolean;
  validationErrors: string[];
  /** DSP pre-flight on the release being built (ISSUE-1815); its errors are in the review step's errors. */
  preflight: PreFlightValidationResult;

  // Navigation
  goToNextStep: () => void;
  goToPreviousStep: () => void;
  canGoNext: boolean;
  canGoPrevious: boolean;

  // Submission
  submitRelease: () => Promise<string>;
  isSubmitting: boolean;
  submitError: string | null;
  /** Plain-language name of the submission step in progress, for the progress view. */
  submitStage: string | null;
  releaseId: string | null;
  /** What happened at each chosen distributor once the release was packaged. */
  sendOutcomes: DistributorSendOutcome[];

  // Reset
  resetWizard: () => void;
}

const STEP_ORDER: WizardStep[] = ['metadata', 'distribution', 'ai_disclosure', 'assets', 'harness', 'review'];

/**
 * Extract real audio metadata (sample rate, bit depth) from a File using the Web Audio API.
 *
 * ISSUE-963: returns null on decode failure instead of fabricating
 * format-based defaults — a file that cannot be decoded must never be
 * displayed/stored as if it were measured.
 */
async function extractAudioMetadata(file: File): Promise<{ sampleRate: number; bitDepth: number; channels: number; format: 'wav' | 'flac'; hash: string } | null> {
  try {
    const measurement = await measureReleaseAudio(file);
    const validationError = validateReleaseAudio(measurement);
    if (validationError) throw new Error(validationError);
    return { ...measurement, hash: await sha256Hex(file) };
  } catch (error: unknown) {
    logger.warn('[useDDEXRelease] AudioContext decoding failed — file cannot be verified:', error);
    return null;
  }
}

/**
 * Extract real image dimensions from an image URL using the Image API.
 *
 * ISSUE-963: returns null on failure instead of fabricating a 3000x3000
 * default — an image that cannot be decoded must never be displayed/stored
 * as if its dimensions were measured.
 */
async function extractImageDimensionsFromUrl(url: string): Promise<{ width: number; height: number } | null> {
  try {
    return await new Promise<{ width: number; height: number }>((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => reject(new Error('Image failed to load'));
      img.src = url;
    });
  } catch (error: unknown) {
    logger.warn('[useDDEXRelease] Failed to extract image dimensions from URL — cover cannot be verified:', error);
    return null;
  }
}

async function extractImageDimensions(file: File): Promise<{ width: number; height: number } | null> {
  const imageUrl = URL.createObjectURL(file);
  try {
    return await new Promise<{ width: number; height: number }>((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => reject(new Error('Image failed to load'));
      img.src = imageUrl;
    });
  } catch (error: unknown) {
    logger.warn('[useDDEXRelease] Failed to extract image dimensions — file cannot be verified:', error);
    return null;
  } finally {
    URL.revokeObjectURL(imageUrl);
  }
}

export function useDDEXRelease(): UseDDEXReleaseReturn {
  const { currentOrganizationId, organizations, userProfile, currentProjectId } = useStore(
    useShallow(state => ({
      currentOrganizationId: state.currentOrganizationId,
      organizations: state.organizations,
      userProfile: state.userProfile,
      currentProjectId: state.currentProjectId,
    }))
  );

  // ISSUE-1696: a solo artist has no organization document (the store keeps
  // the 'org-default' placeholder and an empty list), so requiring a loaded
  // organization blocked every upload and submission in the personal workspace.
  const workspace = useMemo(() => resolveReleaseWorkspace({
    currentOrganizationId,
    organizations,
    userId: userProfile?.id,
  }), [currentOrganizationId, organizations, userProfile?.id]);

  const activeProjectId = currentProjectId || DEFAULT_PROJECT_ID;

  // Get user's preferred distributor from onboarding profile
  const userDistributor = useMemo(() => {
    const profileDistributor = userProfile?.brandKit?.socials?.distributor?.toLowerCase();
    if (profileDistributor && DISTRIBUTOR_NAME_MAP[profileDistributor]) {
      return DISTRIBUTOR_NAME_MAP[profileDistributor];
    }
    return 'distrokid'; // Fallback default
  }, [userProfile?.brandKit?.socials?.distributor]);

  const [currentStep, setCurrentStep] = useState<WizardStep>('metadata');
  const [metadata, setMetadata] = useState<Partial<ExtendedGoldenMetadata>>(createInitialExtendedMetadata);
  const [selectedDistributors, setSelectedDistributors] = useState<DistributorId[]>([userDistributor]);
  const [assets, setAssets] = useState<Partial<ReleaseAssets>>(INITIAL_ASSETS);
  const [uploadProgress, setUploadProgress] = useState({ audio: 0, cover: 0 });

  // Sync distributor selection when userProfile changes (e.g., after onboarding)
  useEffect(() => {
    if (userDistributor && selectedDistributors.length === 1 && selectedDistributors[0] !== userDistributor) {
      // Only auto-update if user hasn't made manual selections
      setSelectedDistributors([userDistributor]);
    }
  }, [userDistributor, selectedDistributors]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitStage, setSubmitStage] = useState<string | null>(null);
  const [sendOutcomes, setSendOutcomes] = useState<DistributorSendOutcome[]>([]);
  const [releaseId, setReleaseId] = useState<string | null>(null);

  // Update metadata
  const updateMetadata = useCallback((updates: Partial<ExtendedGoldenMetadata>) => {
    setMetadata(prev => ({ ...prev, ...updates }));
  }, []);

  // Toggle distributor selection
  const toggleDistributor = useCallback((id: DistributorId) => {
    setSelectedDistributors(prev =>
      prev.includes(id)
        ? prev.filter(d => d !== id)
        : [...prev, id]
    );
  }, []);

  // Update assets
  const updateAssets = useCallback((updates: Partial<ReleaseAssets>) => {
    setAssets(prev => ({ ...prev, ...updates }));
  }, []);

  // Upload asset
  const uploadAsset = useCallback(async (type: 'audio' | 'cover', file: File) => {
    // Master and cover objects are owner-scoped (masters/{uid}, covers/{uid});
    // they need the signed-in artist, not an organization.
    if (!userProfile?.id) {
      const message = 'Sign in again before uploading release files.';
      setSubmitError(message);
      throw new Error(message);
    }

    // ISSUE-963: reject lossy audio formats before uploading any bytes —
    // MP3/AAC were previously accepted by the file picker (and by AAC-aware
    // extraction logic) despite the UI copy promising "WAV or FLAC" only,
    // and were silently relabeled as 'wav' at submission with no
    // transcoding. A release master must actually be lossless.
    if (type === 'audio') {
      const ext = file.name.split('.').pop()?.toLowerCase();
      if (ext !== 'wav' && ext !== 'flac') {
        const message = `"${file.name}" is a ${ext?.toUpperCase() || 'unrecognized'} file. Only WAV or FLAC masters are accepted for release delivery.`;
        setSubmitError(message);
        throw new Error(message);
      }
    }

    try {
      // A rejected master must not leave behind an orphaned package object.
      const audioMetadata = type === 'audio' ? await extractAudioMetadata(file) : null;
      const imageDimensions = type === 'cover' ? await extractImageDimensions(file) : null;
      if (type === 'audio' && !audioMetadata) {
        const message = `Could not decode or validate "${file.name}" — it may be corrupt or violate release-master requirements. It was not uploaded.`;
        setSubmitError(message);
        throw new Error(message);
      }
      if (type === 'cover' && !imageDimensions) {
        const message = `Could not read image dimensions for "${file.name}" — it may be corrupt or an unsupported format. It was not uploaded as cover art.`;
        setSubmitError(message);
        throw new Error(message);
      }
      if (type === 'audio') {
        // DDEX packaging references the same immutable, content-addressed
        // master as ingestion, analysis, video, and the track library.
        const masterFingerprint = metadata.masterFingerprint?.trim() || `SHA256-${audioMetadata.hash}`;
        setUploadProgress(prev => ({ ...prev, audio: 10 }));
        const masterAsset = await masterAudioService.persist(file, {
          userId: userProfile.id,
          masterFingerprint,
        });
        setUploadProgress(prev => ({ ...prev, audio: 100 }));

        const audioInfo = {
          url: masterAsset.downloadUrl,
          mimeType: file.type,
          sizeBytes: file.size,
          format: audioMetadata.format,
          sampleRate: audioMetadata.sampleRate,
          bitDepth: audioMetadata.bitDepth,
          hash: audioMetadata.hash,
          storagePath: masterAsset.storagePath,
          contentHash: masterAsset.contentHash,
          masterFingerprint: masterAsset.masterFingerprint,
        };
        setSubmitError(null);
        updateMetadata({
          userId: userProfile.id,
          masterFingerprint: masterAsset.masterFingerprint,
          masterAsset,
        });
        updateAssets({ audioFile: audioInfo });
        return masterAsset.downloadUrl;
      }

      // Cover art is a release-critical asset, not disposable packaging
      // collateral. Keep one immutable content-addressed object so the server
      // conformance audit can pin its generation and digest to the release.
      setUploadProgress(prev => ({ ...prev, cover: 10 }));
      const coverAsset = await canonicalCoverArtService.persistFile(file, {
        userId: userProfile.id,
        originalFileName: file.name,
      });
      setUploadProgress(prev => ({ ...prev, cover: 100 }));
      const coverInfo = {
        url: coverAsset.download_url,
        mimeType: coverAsset.mime_type,
        sizeBytes: coverAsset.size_bytes,
        width: imageDimensions.width,
        height: imageDimensions.height,
        storagePath: coverAsset.storage_path,
        contentHash: coverAsset.content_hash,
        generationProvenance: { source: 'uploaded' as const },
      };
      setSubmitError(null);
      updateAssets({ coverArt: coverInfo });
      return coverAsset.download_url;
    } catch (error: unknown) {
      logger.error(`Error uploading ${type} asset:`, error);
      // Show every failure of THIS attempt (validation, storage, network,
      // rules) in the wizard; it previously only reached the console.
      const detail = error instanceof Error ? error.message : 'Unknown error';
      setSubmitError(`${type === 'audio' ? 'Audio' : 'Cover art'} upload failed: ${detail}`);
      throw error;
    }
  }, [userProfile, metadata.masterFingerprint, updateAssets, updateMetadata]);

  // Bring an already-created image (Project Assets / Gallery / marketing) into
  // release cover art WITHOUT a download+re-upload round-trip. The bytes are
  // content-addressed through the same immutable canonical cover path so the
  // server conformance audit sees an identical object to a file upload.
  const uploadCoverByUrl = useCallback(async (sourceUrl: string) => {
    if (!userProfile?.id) {
      const message = 'Sign in again before choosing cover art.';
      setSubmitError(message);
      throw new Error(message);
    }

    // Firestore download tokens or gs:// refs both resolve to a fetchable URL.
    const resolved = sourceUrl.startsWith('gs://') ? await resolveStorageUrl(sourceUrl) : sourceUrl;

    const imageDimensions = await extractImageDimensionsFromUrl(resolved);
    if (!imageDimensions) {
      const message = 'Could not read image dimensions for the selected cover — it may be corrupt or an unsupported format.';
      setSubmitError(message);
      throw new Error(message);
    }

    setUploadProgress(prev => ({ ...prev, cover: 10 }));
    const coverAsset = await canonicalCoverArtService.persistFromUrl(resolved, {
      userId: userProfile.id,
    });
    setUploadProgress(prev => ({ ...prev, cover: 100 }));

    const coverInfo = {
      url: coverAsset.download_url,
      mimeType: coverAsset.mime_type,
      sizeBytes: coverAsset.size_bytes,
      width: imageDimensions.width,
      height: imageDimensions.height,
      storagePath: coverAsset.storage_path,
      contentHash: coverAsset.content_hash,
      generationProvenance: { source: 'not_recorded' as const },
    };
    setSubmitError(null);
    updateAssets({ coverArt: coverInfo });
    return coverAsset.download_url;
  }, [userProfile, updateAssets]);

  // DSP pre-flight on the release being built (ISSUE-1815)
  const preflight = useMemo(() => runReleasePreflight(metadata, assets), [metadata, assets]);

  // Validation errors
  const getValidationErrors = useCallback((step: WizardStep): string[] => {
    const errors: string[] = [];

    switch (step) {
      case 'metadata':
        if (!metadata.trackTitle?.trim()) errors.push('Track title is required');
        if (!metadata.artistName?.trim()) errors.push('Artist name is required');
        if (!metadata.genre?.trim()) errors.push('Genre is required');
        if (!metadata.labelName?.trim()) errors.push('Label name is required');
        if (!metadata.releaseDate) errors.push('Release date is required');
        break;

      case 'distribution':
        if (selectedDistributors.length === 0) errors.push('Select at least one distributor');
        if (!metadata.territories?.length) errors.push('Select at least one territory');
        break;

      case 'ai_disclosure':
        { const error = validateReleaseDisclosure(metadata.aiGeneratedContent); if (error) errors.push(error); }
        break;

      case 'assets':
        if (!assets.audioFile) errors.push('Audio file is required');
        if (!assets.coverArt) errors.push('Cover art is required');
        if (assets.coverArt && userProfile) {
          const coverValidation = validateImageForDistributor(
            userProfile,
            assets.coverArt.width,
            assets.coverArt.height
          );
          errors.push(...coverValidation.errors.map(error => `Cover art: ${error}`));
        }
        break;

      case 'harness':
        // Harness compilation is recommended but non-blocking; review still gates release submission.
        break;

      case 'review':
        // Aggregate all errors
        return [
          ...getValidationErrors('metadata'),
          ...getValidationErrors('distribution'),
          ...getValidationErrors('ai_disclosure'),
          ...getValidationErrors('assets'),
          ...preflightBlockingErrors(preflight).map(item => `Pre-flight: ${item.message}`)
        ];
    }

    return errors;
  }, [metadata, selectedDistributors, assets, userProfile, preflight]);

  const validationErrors = getValidationErrors(currentStep);

  // Check if step is valid
  const isStepValid = useCallback((step: WizardStep): boolean => {
    return getValidationErrors(step).length === 0;
  }, [getValidationErrors]);

  // Navigation
  const currentStepIndex = STEP_ORDER.indexOf(currentStep);
  const canGoNext = currentStepIndex < STEP_ORDER.length - 1 && isStepValid(currentStep);
  const canGoPrevious = currentStepIndex > 0;

  const goToNextStep = useCallback(() => {
    if (canGoNext) {
      setCurrentStep(STEP_ORDER[currentStepIndex + 1]!);
    }
  }, [canGoNext, currentStepIndex]);

  const goToPreviousStep = useCallback(() => {
    if (canGoPrevious) {
      setCurrentStep(STEP_ORDER[currentStepIndex - 1]!);
    }
  }, [canGoPrevious, currentStepIndex]);

  // Submit release
  const submitRelease = useCallback(async (): Promise<string> => {
    if (!workspace || !userProfile?.id) {
      const message = userProfile?.id
        ? 'Your selected organization is not loaded. Switch workspace or reload, then submit again.'
        : 'Sign in again before submitting this release.';
      setSubmitError(message);
      throw new Error(message);
    }

    // Navigation normally prevents this, but callers can invoke submission
    // directly. Recheck the real measured asset here so an undersized/non-square
    // cover can never enter the packaging record by bypassing the UI step.
    const disclosureErrors = getValidationErrors('ai_disclosure');
    if (disclosureErrors.length > 0) throw new Error(disclosureErrors.join('; '));
    const assetErrors = getValidationErrors('assets');
    if (assetErrors.length > 0) {
      throw new Error(`Release assets are not ready: ${assetErrors.join('; ')}`);
    }
    // ISSUE-1815: a malformed ISRC or UPC never reaches packaging, even when submit is called directly.
    const preflightErrors = preflightBlockingErrors(preflight);
    if (preflightErrors.length > 0) {
      throw new Error(`Release pre-flight failed: ${preflightErrors.map(item => item.message).join('; ')}`);
    }

    setIsSubmitting(true);
    setSubmitError(null);
    setCurrentStep('submitting');
    setSubmitStage('Saving your release');

    try {
      // ISSUE-964: a retry after a prior packaging failure reuses the
      // existing draft doc instead of creating a duplicate release record.
      let docId = releaseId;

      if (!docId) {
        // ISSUE-963: previously silently relabeled 'aac' as 'wav' here with
        // no transcoding, so a lossy AAC payload could be declared as a
        // lossless WAV master. uploadAsset() now rejects non-WAV/FLAC
        // formats before this point is ever reached; this is a defensive
        // second gate, not the primary enforcement.
        const rawFormat = assets.audioFile?.format;
        if (rawFormat !== 'wav' && rawFormat !== 'flac') {
          throw new Error(`Release audio must be WAV or FLAC (got "${rawFormat || 'unknown'}"). Re-upload a lossless master before submitting.`);
        }
        const audioFormat: AudioFormat = rawFormat;

        // Create release record
        const releaseRecord: Omit<DDEXReleaseRecord, 'id'> = {
          orgId: workspace.orgId,
          projectId: activeProjectId,
          userId: userProfile.id,
          metadata: metadata as ExtendedGoldenMetadata,
          assets: {
            audioUrl: assets.audioFile?.url || '',
            audioFormat,
            audioSampleRate: assets.audioFile?.sampleRate || 44100,
            audioBitDepth: assets.audioFile?.bitDepth || 16,
            ...(assets.audioFile?.storagePath ? { audioStoragePath: assets.audioFile.storagePath } : {}),
            ...(assets.audioFile?.contentHash ? { audioContentHash: assets.audioFile.contentHash } : {}),
            ...(assets.audioFile?.masterFingerprint ? { masterFingerprint: assets.audioFile.masterFingerprint } : {}),
            // Compact form for DDEX: "US-NDM-26-00001" is stored as "USNDM2600001" (ISSUE-1815).
            ...(metadata.isrc?.trim() ? { isrc: IdentifierService.normalizeISRC(metadata.isrc) } : {}),
            coverArtUrl: assets.coverArt?.url || '',
            coverArtWidth: assets.coverArt?.width || 3000,
            coverArtHeight: assets.coverArt?.height || 3000,
            ...(assets.coverArt?.storagePath ? { coverArtStoragePath: assets.coverArt.storagePath } : {}),
            ...(assets.coverArt?.contentHash ? { coverArtContentHash: assets.coverArt.contentHash } : {}),
            ...(assets.coverArt?.generationProvenance ? { coverArtGenerationProvenance: assets.coverArt.generationProvenance } : {}),
          },
          status: 'draft',
          distributors: selectedDistributors.map(id => ({
            distributorId: id,
            status: 'pending'
          })),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };

        // Save to Firestore
        const docRef = await addDoc(collection(db, 'proprietaryIngestionReleases'), {
          ...releaseRecord,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });

        docId = docRef.id;
        setReleaseId(docId);
      }

      // A browser-measured image is only preflight evidence. Before a release
      // can enter packaging, the backend must inspect the immutable object and
      // attach the resulting receipt to this exact release record.
      try {
        const audit = httpsCallable<{ releaseId: string }, { status: 'compliant' | 'non_compliant' | 'unknown' }>(functions, 'auditReleaseArtworkForDelivery');
        setSubmitStage('Checking your cover art');
        const audited = await withStepDeadline('Checking your cover art', 90_000, audit({ releaseId: docId }));
        if (audited.data.status !== 'compliant') {
          throw new Error(`Cover art needs repair: server conformance status is ${audited.data.status}. Replace or re-export the artwork before packaging.`);
        }
      } catch (auditError: unknown) {
        // A stalled check says nothing about the artwork, so do not stamp the record as failed.
        if (auditError instanceof SubmitStepTimeoutError) throw auditError;
        const auditErrorMessage = auditError instanceof Error ? auditError.message : 'Cover-art conformance audit failed';
        await updateDoc(doc(db, 'proprietaryIngestionReleases', docId), {
          status: 'cover_art_audit_failed',
          coverArtAuditError: auditErrorMessage,
          updatedAt: serverTimestamp(),
        });
        throw new Error(`Release cover art was not verified: ${auditErrorMessage}`);
      }

      // ISSUE-964: packaging must succeed before the release is ever
      // marked metadata_complete. A failure here throws (propagating to
      // the outer catch below) instead of being logged and ignored, so
      // the record stays truthfully in packaging_failed with the real
      // error and can be retried without duplicating the draft.
      try {
        setSubmitStage('Packaging your release');
        await withStepDeadline('Packaging your release', 330_000, agentService.runAgent(
          'publishing',
          `Package the definitive assets for release ID: ${docId}.
          Audio URL: ${assets.audioFile?.url}
          Canonical audio storage path: ${assets.audioFile?.storagePath || 'unavailable'}
          Master fingerprint: ${assets.audioFile?.masterFingerprint || metadata.masterFingerprint || 'unavailable'}
          ISRC: ${metadata.isrc?.trim() ? IdentifierService.normalizeISRC(metadata.isrc) : 'not assigned'}
          Cover Art URL: ${assets.coverArt?.url}`
        ));
      } catch (agentError: unknown) {
        // A stalled run is unknown, not failed: leave the record as it is so a retry or the server can finish it.
        if (agentError instanceof SubmitStepTimeoutError) throw agentError;
        const packagingErrorMessage = agentError instanceof Error ? agentError.message : 'Packaging failed';
        logger.error('[useDDEXRelease] Definitive packaging failed:', agentError);
        await updateDoc(doc(db, 'proprietaryIngestionReleases', docId), {
          status: 'packaging_failed',
          packagingError: packagingErrorMessage,
          updatedAt: serverTimestamp()
        });
        throw new Error(`Packaging failed: ${packagingErrorMessage}. Your draft is saved — you can retry.`);
      }

      // Packaging confirmed — only now is it truthful to mark complete.
      setSubmitStage('Finishing up');
      try {
        await withStepDeadline('Finishing up', 30_000, updateDoc(doc(db, 'proprietaryIngestionReleases', docId), {
          status: 'metadata_complete',
          updatedAt: serverTimestamp()
        }));
      } catch (finishError: unknown) {
        // Packaging is confirmed. Firestore keeps an unacknowledged write queued
        // and delivers it when the connection recovers, so a slow
        // acknowledgement must not strand the artist on the spinner.
        if (!(finishError instanceof SubmitStepTimeoutError)) throw finishError;
        logger.warn('[useDDEXRelease] Release status write not acknowledged in time; it stays queued and will sync.', finishError);
      }

      // ISSUE-1772: hand the packaged release to each chosen distributor. Each
      // adapter sends only what it can (SFTP for issued access) and otherwise
      // says where the artist uploads it; every outcome is shown and saved.
      setSubmitStage('Sending to your distributors');
      const outcomes = await sendReleaseToDistributors(
        docId,
        selectedDistributors,
        metadata as ExtendedGoldenMetadata,
        assets as ReleaseAssets,
        id => DISTRIBUTOR_DISPLAY_NAMES[id] ?? id,
      );
      setSendOutcomes(outcomes);
      try {
        await withStepDeadline('Saving where your release went', 30_000, updateDoc(doc(db, 'proprietaryIngestionReleases', docId), {
          distributors: outcomes.map(outcome => ({
            distributorId: outcome.distributorId,
            status: outcome.status,
            message: outcome.message,
            ...(outcome.status === 'sent' ? { submittedAt: new Date().toISOString() } : {}),
          })),
          updatedAt: serverTimestamp(),
        }));
      } catch (recordError: unknown) {
        // The outcomes already happened; a slow or failed write must not hide them.
        logger.warn('[useDDEXRelease] Could not save the distributor outcomes on the release record.', recordError);
      }

      setCurrentStep('complete');

      return docId;
    } catch (error: unknown) {
      const errorMessage = error instanceof SubmitStepTimeoutError
        ? `${error.message} Your release is saved as a draft. Check Publishing in a minute, or submit again.`
        : error instanceof Error ? error.message : 'Failed to submit release';
      setSubmitError(errorMessage);
      setCurrentStep('review');
      throw error;
    } finally {
      setIsSubmitting(false);
      setSubmitStage(null);
    }
  }, [workspace, activeProjectId, userProfile, metadata, assets, selectedDistributors, releaseId, getValidationErrors, preflight]);

  // Reset wizard
  const resetWizard = useCallback(() => {
    setCurrentStep('metadata');
    setMetadata(createInitialExtendedMetadata());
    setSelectedDistributors([userDistributor]); // Use user's preferred distributor
    setAssets(INITIAL_ASSETS);
    setIsSubmitting(false);
    setSubmitError(null);
    setReleaseId(null);
    setSendOutcomes([]);
  }, [userDistributor]);

  return {
    currentStep,
    setCurrentStep,
    metadata,
    updateMetadata,
    selectedDistributors,
    toggleDistributor,
    assets,
    updateAssets,
    uploadAsset,
    uploadCoverByUrl,
    uploadProgress,
    isStepValid,
    validationErrors,
    preflight,
    goToNextStep,
    goToPreviousStep,
    canGoNext,
    canGoPrevious,
    submitRelease,
    isSubmitting,
    submitError,
    submitStage,
    releaseId,
    sendOutcomes,
    resetWizard
  };
}
