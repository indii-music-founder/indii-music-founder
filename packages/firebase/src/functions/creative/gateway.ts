import { onCall, HttpsError, type CallableRequest } from 'firebase-functions/v2/https';
import { z } from 'zod';
import { validateAppCheckV2 } from '../../middleware/appCheck';
import { FUNCTION_INTELLIGENCE_MODELS } from '../../config/models';
import { GenerateAudioSchema, GenerateVideoSchema, GenerateOmniRemixSchema } from '../../shared/creative';
import { normalizeVideoAspectRatio, normalizeVideoDuration, normalizePersonGeneration, normalizeVideoResolution, normalizeVideoSeed } from '../../shared/creativeNormalizers';
import { VideoJobDocumentSchema } from '../../shared/videoJob';
import { checkOperationBudget, finalizeOperationReservation, reduceOperationReservation, requireVerifiedCreativeUser } from '../billing/enforceOperationCost';
import { budgetTierForEntitlement, requireVerifiedServerEntitlement } from '../auth/entitlements';
import { arcjetKey } from '../../config/secrets';
import { policyClassForServerEntitlement, protectAuthenticatedApiRequest } from '../security/arcjet';
import { buildOmniResponseFormat } from './omniResponseFormat';
import {
  adminVideoInputStorage,
  authorizeAndStageVideoInputs,
  createClaimedVideoJob,
  GATEWAY_VIDEO_WORKER_VERSION,
  type VideoInputRequest,
} from './videoJobAuthority';
import { cancelOwnedVideoJobTransactionally } from '../video/renderJobLifecycle';
import { VIDEO_MODEL_IDS, deleteStorageOutputs, estimateOmniVideoCost, estimateVideoCost, getAiClient, getDb, getMediaProvider, getOmniAiClient, getStorage, loadCostReservation, recordUsage, resolveOmniFlashModel, resolveVideoModel, safeDbSet, safeDbUpdate, stripUndefined, supportsTemporalInpaint, uploadToStorage } from './gatewayShared';
import { assertOmniContextBudget, buildOmniPrompt, extensionForMime, loadReferenceImages, recordGatewayFailure, resolveOmniTask, resolveVideoJobMode, toGatewayError } from './gatewayMediaIO';
import { type VideoGenerationJobRecord } from './gatewayVideoJob';
import { generateImageForUser } from './gatewayImage';
import { assertPlanAllowsOmniVideo, resolvePlanVideoLimits } from '../billing/planMediaLimits';
import { type OmniInteractionResponse, assertOwnedPreviousOmniInteraction, fetchInteractionVideo, getPreviousOmniInputTokens, pollInteraction, prepareOwnedVideoForVertex } from './gatewayOmni';
import { buildAudioJobId, estimateTtsCost, extractAudioPcm, isAlreadyExistsError, pcmToWav, replayCompletedAudioJob } from './gatewayAudio';
export { getMediaProvider, getMediaVertexLocation, getOmniVertexLocation, recordUsage, safeDbSet, safeDbUpdate } from './gatewayShared';
export type { MediaKind } from './gatewayShared';
export { MediaGenerationError, classifyMediaFinishFailure } from './gatewayMediaIO';
export { executeVideoJob } from './gatewayVideoJob';
export type { VideoGenerationJobRecord } from './gatewayVideoJob';
export { extractInteractionVideo } from './gatewayOmni';

/**
 * Establishes the server-owned admission chain for every spend-bearing
 * creative callable. Auth and verified-email state are signed by Firebase;
 * entitlement is loaded by the backend; Arcjet then sees only that resolved
 * policy and the raw request. No client tier, rate-limit class, or provider
 * credential is accepted as input.
 */
async function requireCreativeGatewayAdmission(
  request: CallableRequest<unknown>,
  operation: string,
): Promise<{ userId: string; entitlement: Awaited<ReturnType<typeof requireVerifiedServerEntitlement>> }> {
  validateAppCheckV2(request);
  const userId = requireVerifiedCreativeUser(request.auth);
  const entitlement = await requireVerifiedServerEntitlement(userId);
  const protection = await protectAuthenticatedApiRequest(request.rawRequest, {
    userId,
    policy: policyClassForServerEntitlement({
      tier: entitlement.tier,
      isAdmin: request.auth?.token.admin === true,
    }),
    operationId: `${operation}:${crypto.randomUUID()}`,
    skipBodyShield: true,
  });
  if (!protection.allowed) {
    const code = protection.status === 429
      ? 'resource-exhausted'
      : protection.status === 403
        ? 'permission-denied'
        : 'unavailable';
    throw new HttpsError(code, protection.message, {
      code: protection.code,
      ...(protection.retryAfterSeconds ? { retryAfterSeconds: protection.retryAfterSeconds } : {}),
    });
  }
  return { userId, entitlement };
}

const creativeGatewayCallableOptions = {
  secrets: [arcjetKey],
  enforceAppCheck: false,
};

/**
 * generateImageV3 - Routes to Gemini 3 image models via Interactions API.
 */
export const generateImageV3 = onCall({ ...creativeGatewayCallableOptions, timeoutSeconds: 300, memory: '1GiB' }, async (request) => {
  const { userId, entitlement } = await requireCreativeGatewayAdmission(request, 'generate-image');
  return generateImageForUser(userId, request.data, budgetTierForEntitlement(entitlement));
});

/**
 * generateVideoV3 - Routes to Veo 3.1 via the long-running generateVideos API.
 */
export function describeVideoPayloadValidationFailure(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.length > 0 ? issue.path.join('.') : 'request'}: ${issue.message}`)
    .join('; ');
}

export const generateVideoV3 = onCall({ ...creativeGatewayCallableOptions, timeoutSeconds: 540 }, async (request) => {
  const { userId, entitlement } = await requireCreativeGatewayAdmission(request, 'generate-video');
  
  const parsed = GenerateVideoSchema.safeParse(request.data);
  if (!parsed.success) {
    throw new HttpsError('invalid-argument', `Invalid video payload: ${describeVideoPayloadValidationFailure(parsed.error)}`);
  }

  const {
    prompt,
    referenceUri,
    firstFrameUri,
    lastFrameUri,
    sourceVideoUri,
    maskFrameUri,
    maskTrackUri,
    frameRange,
    referenceUris,
    aspectRatio,
    mode,
    model: requestedModel,
    resolution: requestedResolution,
    durationSeconds,
    personGeneration,
    negativePrompt,
    seed,
    enhancePrompt,
    costEstimate: _costEstimate,
    costReservationId,
    directorSettings: requestedDirectorSettings,
    parentId,
    inputManifest,
  } = parsed.data;

  // ISSUE-870: GenerateVideoSchema's aspectRatio enum includes 1:1/3:4/4:3,
  // but Veo only actually produces 16:9 or 9:16 — normalizeVideoAspectRatio()
  // used to silently coerce anything else to 16:9 with no warning. Reject
  // unsupported shapes here instead of lying about what was generated.
  if (aspectRatio !== '16:9' && aspectRatio !== '9:16') {
    throw new HttpsError(
      'invalid-argument',
      `Video generation only supports 16:9 or 9:16 aspect ratios. "${aspectRatio}" is not supported by the video model.`
    );
  }

  // Each plan runs the Veo models and resolutions it sells (Start: Lite 720p,
  // Build: Lite 1080p, Scale and Founding Owner: everything); a request above
  // the plan runs at the plan's best and the response says what changed. A
  // request paid with credits runs as asked on any plan, so the reservation
  // is read here only when the plan would change or refuse the request.
  let reservationLoad: ReturnType<typeof loadCostReservation> | undefined;
  const loadReservation = () => {
    reservationLoad ??= loadCostReservation(userId, costReservationId, 'video');
    return reservationLoad;
  };
  const planVideo = await resolvePlanVideoLimits(
    budgetTierForEntitlement(entitlement),
    requestedModel,
    requestedResolution,
    async () => (await loadReservation()).fundedBy,
  );
  const model = planVideo.model;
  const resolution = planVideo.resolution;

  const isLiteModel = resolveVideoModel(model) === VIDEO_MODEL_IDS.lite;
  const hasReferenceImages = (referenceUris && referenceUris.length > 0) || !!referenceUri;
  if (isLiteModel && hasReferenceImages) {
    throw new HttpsError(
      'failed-precondition',
      planVideo.adjustment
        ? `Reference images need Veo Fast or Pro, and the ${planVideo.adjustment.plan} plan includes Veo Lite only. Pay with credits, remove the reference images or upgrade to Scale.`
        : 'Reference images are not supported with the Veo Lite model tier. Use Fast or Pro tier for reference image support.'
    );
  }

  // Resolve the public request union into Veo's typed provider contract before
  // any reservation lookup, input staging, or job creation. Frame inputs never
  // weaken an explicit No People request.
  const normalizedPersonGeneration = normalizePersonGeneration(personGeneration);

  const jobId = getDb().collection('creative_jobs').doc().id;
  const normalizedResolution = normalizeVideoResolution(resolution, model);
  const hasFrameInput = !!firstFrameUri || !!referenceUri || !!lastFrameUri;
  const normalizedDuration = normalizeVideoDuration(durationSeconds, normalizedResolution, hasFrameInput);
  const modelId = resolveVideoModel(model);
  const effectiveMode = resolveVideoJobMode(mode);
  const resolvedSourceVideoUri = sourceVideoUri || firstFrameUri || referenceUri;
  const resolvedMaskUri = maskTrackUri || maskFrameUri;

  // ISSUE-869: check temporal-inpaint capability BEFORE loading/validating the
  // cost reservation. The reservation itself was already made client-side
  // before this call, so this can't prevent that charge — but it does avoid
  // an extra Firestore read for a request that's going to be rejected anyway,
  // and fails on the clearest, earliest signal available server-side.
  if (effectiveMode === 'temporal_inpaint') {
    if (!supportsTemporalInpaint(modelId)) {
      throw new HttpsError('failed-precondition', `Model ${modelId} does not support temporal inpaint yet.`);
    }
    if (!resolvedSourceVideoUri || !resolvedMaskUri || !frameRange) {
      throw new HttpsError('invalid-argument', 'Temporal inpaint requires sourceVideoUri, maskFrameUri or maskTrackUri, and frameRange.');
    }
  }

  const serverEstimatedCost = estimateVideoCost(normalizedDuration, modelId, effectiveMode, normalizedResolution);
  const loadedReservation = await loadReservation();
  // A request cut to the plan's model or resolution is charged at the price of
  // what runs, so the plan's AI allowance only pays for the video it gets.
  const reservation = planVideo.adjustment && loadedReservation.estimatedCost > serverEstimatedCost + 0.0001
    ? {
        ...loadedReservation,
        estimatedCost: await reduceOperationReservation({
          userId,
          operationId: costReservationId,
          expectedType: 'video',
          newCost: serverEstimatedCost,
        }),
      }
    : loadedReservation;
  // The plan's monthly AI limit is only as good as the price it is charged.
  // A reservation smaller than the server's price would let a browser spend
  // more than it reserved, so it is refused rather than logged.
  if (reservation.estimatedCost + 0.0001 < serverEstimatedCost) {
    throw new HttpsError(
      'failed-precondition',
      `The cost reservation ($${reservation.estimatedCost.toFixed(2)}) does not cover this video ($${serverEstimatedCost.toFixed(2)}). Reserve again and retry.`,
    );
  }

  const requestedInputs: VideoInputRequest[] = [
    ...(sourceVideoUri ? [{
      role: 'source_video',
      uri: sourceVideoUri,
      kind: 'video' as const,
    }] : []),
    ...((firstFrameUri || referenceUri) ? [{
      role: 'first_frame',
      uri: firstFrameUri || referenceUri!,
      kind: 'image' as const,
    }] : []),
    ...(lastFrameUri ? [{ role: 'last_frame', uri: lastFrameUri, kind: 'image' as const }] : []),
    ...(referenceUris ?? []).map((uri, index) => ({ role: `reference_${index}`, uri, kind: 'image' as const })),
    ...(resolvedMaskUri ? [{
      role: 'mask',
      uri: resolvedMaskUri,
      kind: maskTrackUri ? 'mask' as const : 'image' as const,
    }] : []),
    ...(inputManifest ?? []).map(input => ({
      role: `manifest_${input.role}`,
      uri: input.uri,
      kind: 'image' as const,
    })),
  ];
  const verifiedInputs = await authorizeAndStageVideoInputs(
    userId,
    jobId,
    requestedInputs,
    adminVideoInputStorage(getStorage()),
  );
  const stagedByOriginal = new Map(verifiedInputs.map(input => [input.originalUri, input.stagedUri]));
  const staged = (uri: string | undefined): string | undefined => uri ? stagedByOriginal.get(uri) : undefined;
  const stagedFirstFrameUri = staged(firstFrameUri || referenceUri);
  const stagedLastFrameUri = staged(lastFrameUri);
  const stagedSourceVideoUri = staged(resolvedSourceVideoUri);
  const stagedMaskUri = staged(resolvedMaskUri);
  const stagedReferenceUris = (referenceUris ?? []).map(uri => staged(uri)).filter((uri): uri is string => !!uri);
  const stagedInputManifest = inputManifest?.map(input => ({
    ...input,
    uri: staged(input.uri)!,
  }));
  const inputUris = verifiedInputs.map(input => input.stagedUri);
  const maskUris = stagedMaskUri ? [stagedMaskUri] : [];
  const directorFps = requestedDirectorSettings?.fps ?? 24;
  const directorSettings = {
    fps: directorFps,
    durationSeconds: normalizedDuration,
    totalFrames: normalizedDuration * directorFps,
    aspectRatio: normalizeVideoAspectRatio(aspectRatio),
    resolution: normalizedResolution,
    ...(normalizeVideoSeed(seed ?? requestedDirectorSettings?.seed ?? undefined) !== undefined
      ? { seed: normalizeVideoSeed(seed ?? requestedDirectorSettings?.seed ?? undefined) }
      : {}),
    ...(requestedDirectorSettings?.cameraPhysics
      ? { cameraPhysics: requestedDirectorSettings.cameraPhysics }
      : {}),
    ...(stagedFirstFrameUri ? { firstFrameUri: stagedFirstFrameUri } : {}),
    ...(stagedLastFrameUri ? { lastFrameUri: stagedLastFrameUri } : {}),
    ...(requestedDirectorSettings?.cameraMovement
      ? { cameraMovement: requestedDirectorSettings.cameraMovement }
      : {}),
    ...(requestedDirectorSettings?.motionStrength !== undefined
      ? { motionStrength: requestedDirectorSettings.motionStrength }
      : {}),
  };

  const jobRecord: VideoGenerationJobRecord = {
    id: jobId,
    schemaVersion: 1,
    workerVersion: GATEWAY_VIDEO_WORKER_VERSION,
    userId,
    mode: effectiveMode,
    status: 'queued',
    type: 'video',
    prompt,
    aspectRatio,
    resolution,
    durationSeconds,
    negativePrompt,
    personGeneration: normalizedPersonGeneration,
    seed,
    enhancePrompt,
    firstFrameUri: stagedFirstFrameUri,
    lastFrameUri: stagedLastFrameUri,
    referenceUri: staged(referenceUri),
    referenceUris: stagedReferenceUris,
    progress: 0,
    payload: {
      prompt,
      sourceVideoUri: stagedSourceVideoUri,
      maskFrameUri: staged(maskFrameUri),
      maskTrackUri: staged(maskTrackUri),
      frameRange,
      inputManifest: stagedInputManifest,
      cameraPhysics: undefined,
    },
    directorSettings,
    provider: getMediaProvider(),
    model: modelId,
    costEstimate: serverEstimatedCost,
    costReservationId,
    retryCount: 0,
    inputUris,
    tempUris: [],
    persistentUris: [...inputUris, ...maskUris],
    maskUris,
    verifiedInputs,
    maskMetadata: {
      mode: effectiveMode,
      sourceVideoUri: stagedSourceVideoUri,
      maskFrameUri: staged(maskFrameUri),
      maskTrackUri: staged(maskTrackUri),
      frameRange,
      hasTemporalMask: effectiveMode === 'temporal_inpaint',
    },
    metadata: {
      model: modelId,
      aspectRatio: normalizeVideoAspectRatio(aspectRatio),
      resolution: normalizedResolution,
      durationSeconds: normalizedDuration,
      hasFirstFrame: !!stagedFirstFrameUri,
      hasLastFrame: !!stagedLastFrameUri,
      referenceCount: stagedReferenceUris.length,
      mode: effectiveMode,
      hasTemporalMask: effectiveMode === 'temporal_inpaint',
      sourceVideoUri: stagedSourceVideoUri,
      maskFrameUri: staged(maskFrameUri),
      maskTrackUri: staged(maskTrackUri),
      frameRange,
    },
    parentId,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  VideoJobDocumentSchema.parse(jobRecord);
  try {
    await createClaimedVideoJob(getDb(), {
      ownerUid: userId,
      reservationId: costReservationId,
      jobId,
      expectedCost: serverEstimatedCost,
      jobRecord,
    });
  } catch (error) {
    await deleteStorageOutputs(inputUris);
    throw error;
  }
  await safeDbSet(jobId, jobRecord, 'creative_jobs');

  return planVideo.adjustment ? { jobId, planAdjustment: planVideo.adjustment } : { jobId };
});

export const cancelVideoJob = onCall({ ...creativeGatewayCallableOptions, timeoutSeconds: 30 }, async (request) => {
  const { userId } = await requireCreativeGatewayAdmission(request, 'cancel-video');

  const schema = z.object({ jobId: z.string().min(1) });
  const parsed = schema.safeParse(request.data);
  if (!parsed.success) throw new HttpsError('invalid-argument', 'jobId is required.');

  const { jobId } = parsed.data;
  const result = await cancelOwnedVideoJobTransactionally(getDb(), {
    jobId,
    ownerUid: userId,
    cancelledAt: new Date().toISOString(),
  });

  return { jobId, status: result.status };
});

/**
 * generateOmniRemixV3 - Gemini Omni Flash generation and conversational editing.
 */
export const generateOmniRemixV3 = onCall({ ...creativeGatewayCallableOptions, timeoutSeconds: 540, memory: '2GiB' }, async (request) => {
  const { userId, entitlement } = await requireCreativeGatewayAdmission(request, 'generate-omni-remix');

  const parsed = GenerateOmniRemixSchema.safeParse(request.data);
  if (!parsed.success) {
    throw new HttpsError('invalid-argument', 'Invalid Omni payload. Upload media to Cloud Storage and pass gs:// URIs only.');
  }

  const data = parsed.data;
  const jobId = getDb().collection('creative_jobs').doc().id;
  const modelId = resolveOmniFlashModel();
  const task = resolveOmniTask(data);
  const omniPrompt = buildOmniPrompt(data, task);
  const durationSeconds = Math.min(10, Math.max(3, data.durationSeconds));
  // Official paid-tier Standard pricing is approximately $0.10 per second of
  // 720p output. This is deliberately independent of the retired pipelineMode.
  const serverEstimatedCost = estimateOmniVideoCost(durationSeconds, data.resolution);

  if (!data.costReservationId) {
    throw new HttpsError('failed-precondition', 'Missing cost reservation. Reserve cost before submitting the job.');
  }
  const reservation = await loadCostReservation(userId, data.costReservationId, 'video');
  // Omni remix is part of Scale and Founding Owner, or paid with credits.
  assertPlanAllowsOmniVideo(budgetTierForEntitlement(entitlement), reservation.fundedBy);
  if (Math.abs(reservation.estimatedCost - serverEstimatedCost) > 0.01) {
    throw new HttpsError('failed-precondition', 'Cost reservation estimate does not match the current Omni job estimate.');
  }

  let outputCompleted = false;
  let outputUri: string | null = null;
  try {
    if (data.audioUri) {
      throw new HttpsError(
        'failed-precondition',
        'Gemini Omni Flash does not accept uploaded audio references. Add your audio in the timeline mixer; final export replaces generated video audio.',
      );
    }
    const previousJob = data.previousInteractionId && data.previousJobId
      ? await assertOwnedPreviousOmniInteraction(userId, data.previousJobId, data.previousInteractionId)
      : undefined;

    const initialJob = {
      id: jobId,
      userId,
      status: 'processing',
      type: 'omni-video',
      task,
      prompt: data.prompt,
      model: modelId,
      progress: 0,
      parentId: data.parentId,
      costEstimate: reservation.estimatedCost,
      costReservationId: data.costReservationId,
      previousInteractionId: data.previousInteractionId,
      previousJobId: data.previousJobId,
      metadata: {
        task,
        aspectRatio: data.aspectRatio,
        durationSeconds,
        hasSourceVideo: !!data.referenceVideoUri,
        referenceVideoCount: data.referenceVideoUris?.length ?? 0,
        hasFirstFrame: !!data.firstFrameUri,
        referenceCount: data.referenceUris?.length ?? 0,
        storyboardFrameCount: data.storyboard?.length ?? 0,
        synthIdExpectedByProvider: true,
      },
      createdAt: new Date().toISOString()
    };

    // Omni interaction IDs are required for secure stateful edits, so the job
    // record is part of the transaction boundary rather than best-effort telemetry.
    // Optional fields (parentId, previousInteractionId, previousJobId) may be
    // absent — Firestore rejects undefined values, so strip them first.
    await getDb().collection('creative_jobs').doc(jobId).set(stripUndefined(initialJob));
    const ai = getOmniAiClient();
    const sourceVideo = data.referenceVideoUri && !data.previousInteractionId
      ? await prepareOwnedVideoForVertex(userId, data.referenceVideoUri)
      : undefined;
    const referenceVideos = await Promise.all((data.referenceVideoUris ?? []).map(uri =>
      prepareOwnedVideoForVertex(userId, uri, 3)));
    const previousMetadata = previousJob?.metadata && typeof previousJob.metadata === 'object'
      ? previousJob.metadata as Record<string, unknown>
      : undefined;
    const previousSequenceSeconds = Number(previousMetadata?.sequenceDurationSeconds ?? previousMetadata?.durationSeconds ?? 0);
    const sequenceDurationSeconds = task === 'extend'
      ? (sourceVideo?.durationSeconds ?? previousSequenceSeconds) + durationSeconds
      : (previousSequenceSeconds || durationSeconds);
    if (task === 'extend' && (!Number.isFinite(sequenceDurationSeconds) || sequenceDurationSeconds > 40.05)) {
      throw new HttpsError('invalid-argument', 'Omni video extension is limited to a total sequence length of 40 seconds.');
    }
    const referenceImages = await loadReferenceImages(userId, {
      referenceUri: data.firstFrameUri,
      referenceUris: [
        ...(data.lastFrameUri ? [data.lastFrameUri] : []),
        ...(data.referenceUris ?? []),
        ...(data.storyboard ?? []).flatMap(frame => frame.referenceUri ? [frame.referenceUri] : []),
      ],
    });

    // `usage.total_input_tokens` is cumulative for stateful Interactions. For
    // jobs created before we began persisting it, retrieve the owned provider
    // interaction once; if it cannot supply usage, fail closed rather than
    // pretending a byte estimate is provider token accounting.
    let previousInteractionInputTokens = getPreviousOmniInputTokens(previousJob);
    if (previousJob && !Number.isSafeInteger(previousInteractionInputTokens)) {
      const providerPrevious = await ai.interactions.get(data.previousInteractionId!) as OmniInteractionResponse;
      previousInteractionInputTokens = providerPrevious.usage?.total_input_tokens ?? Number.NaN;
    }
    const contextBudget = await assertOmniContextBudget(
      ai,
      modelId,
      omniPrompt,
      referenceImages,
      [sourceVideo, ...referenceVideos]
        .filter((video): video is NonNullable<typeof video> => Boolean(video))
        .map(video => ({ uri: video.input.uri, mimeType: video.mimeType })),
      previousJob ? previousInteractionInputTokens : 0,
    );
    await safeDbUpdate(jobId, { 'metadata.contextBudget': contextBudget });

    const input = [
      ...(sourceVideo ? [sourceVideo.input] : []),
      ...referenceVideos.map(video => video.input),
      // NOTE: the Omni interactions API uses its own Step schema where
      // {type:'image', mime_type, data} IS the canonical shape — do NOT
      // convert these to inlineData (that is the generateContent Part shape).
      ...referenceImages.map(r => ({ type: 'image' as const, mime_type: r.mimeType, data: r.data })),
      { type: 'text' as const, text: omniPrompt },
    ];

    const interaction = await ai.interactions.create({
      model: modelId,
      input,
      generation_config: {
        video_config: {
          task,
        },
      },
      response_format: buildOmniResponseFormat(task, data.aspectRatio, data.resolution, durationSeconds),
      ...(data.previousInteractionId ? { previous_interaction_id: data.previousInteractionId } : {}),
      background: false,
      stream: false,
      store: true,
    });

    const finished = await pollInteraction(ai, interaction as OmniInteractionResponse, jobId);
    const { buffer, mimeType } = await fetchInteractionVideo(ai, finished);
    outputUri = await uploadToStorage(
      userId,
      buffer,
      extensionForMime(mimeType, 'mp4'),
      mimeType,
      {
        jobId,
        category: 'video',
        purpose: 'outputs',
      },
    );

    await getDb().collection('creative_jobs').doc(jobId).update(stripUndefined({
      status: 'completed',
      resultUri: outputUri,
      interactionId: finished.id,
      progress: 100,
      costEstimate: reservation.estimatedCost,
      costReservationId: data.costReservationId,
      metadata: {
        model: modelId,
        task,
        aspectRatio: data.aspectRatio,
        resolution: data.resolution,
        durationSeconds,
        sequenceDurationSeconds,
        mimeType,
        sourceInputUri: sourceVideo?.input.uri,
        referenceInputUris: referenceVideos.map(video => video.input.uri),
        hasSourceVideo: !!data.referenceVideoUri,
        hasFirstFrame: !!data.firstFrameUri,
        hasLastFrame: !!data.lastFrameUri,
        referenceCount: data.referenceUris?.length ?? 0,
        referenceVideoCount: referenceVideos.length,
        storyboardFrameCount: data.storyboard?.length ?? 0,
        synthIdAppliedByProvider: true,
        usage: finished.usage,
        contextBudget,
      },
      completedAt: new Date().toISOString()
    }));
    outputCompleted = true;
    // ISSUE-1365: usage accounting — video minutes must appear in the
    // settings meters. The record type is 'video' with seconds as amount
    // (matching getUsageStats: videoDurationSeconds += amount).
    await recordUsage(userId, 'video', durationSeconds);
    try {
      await finalizeOperationReservation({
        userId,
        operationId: data.costReservationId,
        outcome: 'SETTLED',
      });
    } catch {
      console.error('[generateOmniRemixV3] Output completed; reservation settlement needs reconciliation', { jobId });
    }

    return {
      jobId,
      resultUri: outputUri,
      interactionId: finished.id,
      task,
      synthIdApplied: true,
    };
  } catch (error: unknown) {
    const gatewayError = recordGatewayFailure('Omni remix', jobId, error);
    if (!outputCompleted && outputUri) await deleteStorageOutputs([outputUri]);
    await safeDbUpdate(jobId, {
      status: 'failed',
      error: gatewayError.message,
      errorCode: gatewayError.code,
      failedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    if (!outputCompleted) {
      try {
        await finalizeOperationReservation({
          userId,
          operationId: data.costReservationId,
          outcome: 'VOIDED',
        });
      } catch {
        console.error('[generateOmniRemixV3] Failed to release cost reservation', { jobId });
      }
    }
    throw gatewayError;
  }
});

/**
 * Durable, idempotent single-speaker TTS gateway. The server owns cost
 * reservation, generation, Storage persistence, and audio-library metadata.
 */
export const generateAudioV3 = onCall({ ...creativeGatewayCallableOptions, timeoutSeconds: 300, memory: '1GiB' }, async (request) => {
  const { userId, entitlement } = await requireCreativeGatewayAdmission(request, 'generate-audio');

  const parsed = GenerateAudioSchema.safeParse(request.data);
  if (!parsed.success) {
    throw new HttpsError('invalid-argument', 'Invalid TTS payload. Provide prompt, supported voice, and UUID requestId.');
  }

  const { prompt, voice, requestId } = parsed.data;
  const jobId = buildAudioJobId(userId, requestId);
  const db = getDb();
  const jobRef = db.collection('creative_jobs').doc(jobId);
  const createdAt = new Date().toISOString();

  try {
    await jobRef.create({
      id: jobId,
      userId,
      status: 'processing',
      type: 'audio',
      audioType: 'tts',
      prompt,
      voice,
      requestId,
      model: FUNCTION_INTELLIGENCE_MODELS.SPEECH.GENERATION,
      createdAt,
      updatedAt: createdAt,
    });
  } catch (error: unknown) {
    if (isAlreadyExistsError(error)) return replayCompletedAudioJob(jobId, userId);
    throw toGatewayError(error, 'Audio request initialization failed');
  }

  let outputUri: string | undefined;
  let operationId: string | undefined;
  try {
    const estimatedCost = estimateTtsCost(prompt);
    const reservation = await checkOperationBudget({
      userId,
      entitlementTier: budgetTierForEntitlement(entitlement),
      estimatedCost,
      operationType: 'audio',
      metadata: {
        jobId,
        requestId,
        model: FUNCTION_INTELLIGENCE_MODELS.SPEECH.GENERATION,
        type: 'tts',
      },
    });
    if (!reservation.allowed || !reservation.operationId) {
      throw new HttpsError('resource-exhausted', reservation.reason || 'Audio generation cost reservation was denied.');
    }
    operationId = reservation.operationId;
    await jobRef.update({ costEstimate: estimatedCost, costReservationId: operationId, updatedAt: new Date().toISOString() });

    const ai = getAiClient('audio');
    // ISSUE-1392: the TTS model rejects interactions.create ("400 Unsupported
    // model interaction: gemini-3.1-flash-tts-preview") — it must be driven
    // through models.generateContent with a string speechConfig (the SDK maps
    // it to voiceConfig.prebuiltVoiceConfig.voiceName) and AUDIO modality.
    const interaction = await ai.models.generateContent({
      model: FUNCTION_INTELLIGENCE_MODELS.SPEECH.GENERATION,
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      config: {
        speechConfig: voice,
        responseModalities: ['AUDIO'],
      },
    });
    const { pcm, sampleRate } = extractAudioPcm(interaction);
    const wav = pcmToWav(pcm, sampleRate);
    const actualDuration = Math.max(0.001, pcm.length / (sampleRate * 2));
    outputUri = await uploadToStorage(userId, wav, 'wav', 'audio/wav', {
      category: 'audio',
      purpose: 'outputs',
    });

    const completedAt = new Date().toISOString();
    const assetRef = db.collection('audio_assets').doc(jobId);
    const batch = db.batch();
    batch.set(assetRef, {
      id: jobId,
      userId,
      type: 'tts',
      prompt,
      mimeType: 'audio/wav',
      estimatedDuration: actualDuration,
      generatedAt: completedAt,
      storageUrl: outputUri,
      voicePreset: voice,
      fullText: prompt,
    });
    batch.update(jobRef, {
      status: 'completed',
      resultUri: outputUri,
      mimeType: 'audio/wav',
      estimatedDuration: actualDuration,
      costReservationId: operationId,
      completedAt,
      updatedAt: completedAt,
    });
    await batch.commit();

    try {
      await finalizeOperationReservation({ userId, operationId, outcome: 'SETTLED' });
    } catch {
      console.error('[generateAudioV3] Audio completed; reservation settlement queued for reconciliation', { jobId });
    }

    return {
      jobId,
      libraryAssetId: jobId,
      resultUri: outputUri,
      mimeType: 'audio/wav',
    };
  } catch (error: unknown) {
    const gatewayError = recordGatewayFailure('Audio generation', jobId, error);
    if (outputUri) await deleteStorageOutputs([outputUri]);
    await jobRef.set({
      status: 'failed',
      error: gatewayError.message,
      errorCode: gatewayError.code,
      failedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }, { merge: true }).catch(_jobError => {
      console.error('[generateAudioV3] Failed to record audio job failure', { jobId });
    });
    if (operationId) {
      try {
        await finalizeOperationReservation({ userId, operationId, outcome: 'VOIDED' });
      } catch {
        console.error('[generateAudioV3] Failed to release audio reservation', { jobId });
      }
    }
    throw gatewayError;
  }
});
