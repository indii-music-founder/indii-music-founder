/**
 * Creative gateway image job: the work generateImageV3 runs once the caller is admitted.
 */
import { HttpsError } from 'firebase-functions/v2/https';
import { GenerateImageSchema } from '../../shared/creative';
import { finalizeOperationReservation, reduceOperationReservation } from '../billing/enforceOperationCost';
import { type GeminiContentResponse, deleteStorageOutputs, estimateImageCost, getAiClient, getDb, getMediaProvider, loadCostReservation, normalizeImageSize, normalizeThinkingLevel, recordUsage, resolveImageModel, safeDbSet, safeDbUpdate, uploadToStorage } from './gatewayShared';
import { type BudgetTier } from '../auth/entitlements';
import { applyPlanImageLimits } from '../billing/planMediaLimits';
import { extensionForMime, extractInteractionImage, extractInteractionMetadata, loadReferenceImages, recordGatewayFailure } from './gatewayMediaIO';

/** The image job for an admitted caller: validate, check the cost reservation, generate, store and record usage. */
export async function generateImageForUser(userId: string, data: unknown, tier: BudgetTier) {
  const parsed = GenerateImageSchema.safeParse(data);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
      .join('; ');
    throw new HttpsError(
      'invalid-argument',
      `Payload validation failed (${details}). Ensure no base64 is passed and only gs:// URIs are used.`,
    );
  }

  const {
    prompt,
    sessionId,
    aspectRatio,
    model: requestedModel,
    imageSize: requestedImageSize,
    count,
    thinkingLevel,
    includeThoughts,
    responseFormat,
    useGoogleSearch,
    useGrounding,
    useImageSearch,
    costReservationId,
  } = parsed.data;
  const reservation = await loadCostReservation(userId, costReservationId, 'image');
  // Each plan runs the image models and sizes it sells (Start: Flash up to 1K,
  // Build: Pro up to 2K, Scale and Founding Owner: everything up to 4K). A
  // request above the plan runs at the plan's best and the response says so.
  // A request paid with credits runs as asked on any plan.
  const planImage = applyPlanImageLimits(tier, requestedModel, normalizeImageSize(requestedImageSize), reservation.fundedBy);
  const model = planImage.adjustment && planImage.adjustment.requested.model !== planImage.model
    ? planImage.model
    : requestedModel;
  const imageSize = planImage.imageSize;
  const jobId = getDb().collection('creative_jobs').doc().id;
  // Price the request on the server from the model, output size and count;
  // a 4K Pro image costs over three times a 1K Flash one.
  const minimumReservedCost = estimateImageCost(resolveImageModel(model), normalizeImageSize(imageSize), count);
  if (reservation.estimatedCost + 0.0001 < minimumReservedCost) {
    throw new HttpsError(
      'failed-precondition',
      `Cost reservation ($${reservation.estimatedCost.toFixed(2)}) does not cover ${count} requested images ($${minimumReservedCost.toFixed(2)}).`,
    );
  }
  // A request cut to the plan's model or size is charged at the price of what
  // runs, so the plan's AI allowance only pays for the images it gets.
  if (planImage.adjustment && reservation.estimatedCost > minimumReservedCost + 0.0001) {
    await reduceOperationReservation({
      userId,
      operationId: costReservationId,
      expectedType: 'image',
      newCost: minimumReservedCost,
    });
  }
  let outputCompleted = false;
  const outputUris: string[] = [];
  // Record the selected backend, not credentials or provider response data.
  // The explicit production deployment value makes this durable evidence of
  // postpaid Vertex routing for image jobs.
  const mediaProvider = getMediaProvider();

  try {
    await safeDbSet(jobId, {
      id: jobId,
      userId,
      sessionId,
      status: 'processing',
      type: 'image',
      provider: mediaProvider,
      prompt,
      requestedCount: count,
      costReservationId,
      createdAt: new Date().toISOString()
    });
    const ai = getAiClient('image');
    const imageAi = ai as unknown as {
      interactions?: { create: (data: Record<string, unknown>) => Promise<unknown> };
      models: { generateContent: (data: Record<string, unknown>) => Promise<unknown> };
    };
    const modelId = resolveImageModel(model);
    const normalizedThinkingLevel = normalizeThinkingLevel(thinkingLevel);
    const normalizedImageSize = normalizeImageSize(imageSize);
    const referenceImages = await loadReferenceImages(userId, parsed.data);
    // ISSUE-1382: the two Gemini APIs take DIFFERENT input shapes:
    // - interactions.create uses its own Step schema and REQUIRES the 'type'
    //   field on every step ('The type parameter is required at input[1]' —
    //   live 21:41 when inlineData was sent there).
    // - models.generateContent uses standard Parts, recognized only by
    //   inlineData/text/fileData keys ('parts[1].data: required oneof field
    //   "data"' — live 18:46 when the Step shape was sent there).
    // Build each input for its API.
    const interactionInput = [
      { type: 'text' as const, text: prompt },
      ...referenceImages.map(ref => ({
        type: 'image' as const,
        mime_type: ref.mimeType,
        data: ref.data,
      })),
    ];
    const generateContentInput = [
      { type: 'text' as const, text: prompt },
      ...referenceImages.map(ref => ({
        inlineData: {
          mimeType: ref.mimeType,
          data: ref.data,
        },
      })),
    ];
    if (useImageSearch) {
      throw new HttpsError(
        'failed-precondition',
        'Image Search grounding is not supported by the current image generation models.'
      );
    }
    if ((useGoogleSearch || useGrounding) && model === 'fast') {
      throw new HttpsError(
        'failed-precondition',
        'Search grounding is not supported on the Fast image generation model. Switch to Pro tier for search grounding.'
      );
    }

    const searchTypes: Array<'web_search' | 'image_search' | 'enterprise_web_search'> = ['web_search'];
    const googleSearchTool = (useGoogleSearch || useGrounding) && model === 'pro'
      ? [{
          type: 'google_search' as const,
          search_types: searchTypes,
        }]
      : undefined;

    const generatedImages: Array<{ data: string; mimeType: string }> = [];
    const narrationParts: string[] = [];
    const thoughtSummaries: string[] = [];

    for (let imageIndex = 0; imageIndex < count; imageIndex += 1) {
      let image: { data: string; mimeType: string } | undefined;

      let usedInteractions = false;

      if (imageAi.interactions) {
        try {
            const interaction = await imageAi.interactions.create({
              model: modelId,
              input: interactionInput,
              response_modalities: responseFormat === 'image_and_text' ? ['text', 'image'] : ['image'],
              generation_config: {
                image_config: {
                  aspect_ratio: aspectRatio,
                  ...(normalizedImageSize ? { image_size: normalizedImageSize } : {}),
                },
                ...(normalizedThinkingLevel && model === 'fast'
                  ? { thinking_level: normalizedThinkingLevel }
                  : {}),
                ...(includeThoughts ? { thinking_summaries: 'auto' } : {}),
              },
              ...(googleSearchTool ? { tools: googleSearchTool } : {}),
            });
            image = extractInteractionImage(interaction);
            const metadata = extractInteractionMetadata(interaction);
            if (metadata.textNarration) narrationParts.push(metadata.textNarration);
            if (metadata.thoughtSummary) thoughtSummaries.push(metadata.thoughtSummary);
            usedInteractions = true;
        } catch (e: unknown) {
            if (e instanceof Error && (
                e.message.includes('Unsupported model interaction')
                || /Model ['"][^'"]+['"] is not supported by the Interactions API\.?/i.test(e.message)
            )) {
                console.log(`[generateImageV3] interactions.create unsupported for ${modelId}, falling back to models.generateContent`);
            } else {
                throw e;
            }
        }
      } 
      
      if (!usedInteractions) {
        console.log('[generateImageV3] Falling back to models.generateContent...');
        const thinkingConfig = {
          ...(normalizedThinkingLevel && model === 'fast'
            ? { thinkingLevel: normalizedThinkingLevel.charAt(0).toUpperCase() + normalizedThinkingLevel.slice(1) }
            : {}),
          ...(includeThoughts ? { includeThoughts: true } : {}),
        };

        // ISSUE-1378: Vertex occasionally returns an EMPTY response
        // (no candidates / no parts / no inline data) on an otherwise fine
        // request — observed live at 12:56:40 (job Gl9F0xlep4X5oeRzbWEV,
        // 'No parts in response.'). Retry ONCE on exactly this transient
        // class before surfacing an error; anything else propagates
        // unchanged. The extraction below appends nothing before the empty
        // checks throw, so a retry cannot double-append narration.
        const runGenerateContent = async (): Promise<{
          image: { data: string; mimeType: string };
          textNarration: string;
          thoughtSummary: string;
        }> => {
          const response = await imageAi.models.generateContent({
            model: modelId,
            contents: generateContentInput,
            config: {
              responseModalities: responseFormat === 'image_and_text' ? ['TEXT', 'IMAGE'] : ['IMAGE'],
              imageConfig: {
                aspectRatio: aspectRatio,
                ...(normalizedImageSize ? { imageSize: normalizedImageSize } : {}),
              },
              ...(Object.keys(thinkingConfig).length > 0 ? { thinkingConfig } : {}),
              ...(googleSearchTool ? { tools: googleSearchTool } : {}),
            }
          });

          const candidates = (response as GeminiContentResponse).candidates;
          if (!candidates || candidates.length === 0) {
            throw new Error('No candidates returned from Gemini API.');
          }
          const parts = candidates[0].content?.parts;
          if (!parts || parts.length === 0) {
            throw new Error('No parts in response.');
          }
          const part = parts.find(candidatePart => candidatePart.inlineData?.data && !candidatePart.thought);
          if (!part?.inlineData?.data) {
            throw new Error('No image data found in response.');
          }
          const textNarration = parts
            .filter(candidatePart => candidatePart.text && !candidatePart.thought)
            .map(candidatePart => candidatePart.text)
            .join('\n\n');
          const thoughtSummary = parts
            .filter(candidatePart => candidatePart.text && candidatePart.thought)
            .map(candidatePart => candidatePart.text)
            .join('\n\n');
          return {
            image: { data: part.inlineData.data, mimeType: part.inlineData.mimeType || 'image/png' },
            textNarration,
            thoughtSummary,
          };
        };

        const EMPTY_RESPONSE_MARKERS = [
          'No candidates returned from Gemini API.',
          'No parts in response.',
          'No image data found in response.',
        ];
        let generateResult: { image: { data: string; mimeType: string }; textNarration: string; thoughtSummary: string };
        try {
          generateResult = await runGenerateContent();
        } catch (error: unknown) {
          if (error instanceof Error && EMPTY_RESPONSE_MARKERS.includes(error.message)) {
            console.warn(`[generateImageV3] Empty Gemini response (${error.message}) — retrying once...`);
            generateResult = await runGenerateContent();
          } else {
            throw error;
          }
        }

        image = generateResult.image;
        if (generateResult.textNarration) narrationParts.push(generateResult.textNarration);
        if (generateResult.thoughtSummary) thoughtSummaries.push(generateResult.thoughtSummary);
      }
      if (!image) {
        throw new Error('Image generation failed to produce output.');
      }
      generatedImages.push(image);
    }

    for (const image of generatedImages) {
      const buffer = Buffer.from(image.data, 'base64');
      outputUris.push(await uploadToStorage(
        userId,
        buffer,
        extensionForMime(image.mimeType, 'jpg'),
        image.mimeType,
      ));
    }
    
    await safeDbUpdate(jobId, {
      status: 'completed',
      provider: mediaProvider,
      resultUri: outputUris[0],
      resultUris: outputUris,
      outputCount: outputUris.length,
      ...(narrationParts.length > 0 ? { textNarration: narrationParts.join('\n\n') } : {}),
      ...(thoughtSummaries.length > 0 ? { thoughtSummary: thoughtSummaries.join('\n\n') } : {}),
      completedAt: new Date().toISOString()
    });
    outputCompleted = true;
    console.info('[generateImageV3] Image generation completed', {
      jobId,
      provider: mediaProvider,
      outputCount: outputUris.length,
    });
    // ISSUE-1365: usage accounting — settings meters must reflect real
    // generations. Each output image counts as one usage record.
    await recordUsage(userId, 'image', outputUris.length, sessionId);
    try {
      await finalizeOperationReservation({ userId, operationId: costReservationId, outcome: 'SETTLED' });
    } catch {
      console.error('[generateImageV3] Output completed but reservation settlement needs reconciliation', { jobId });
    }

    return {
      jobId,
      resultUri: outputUris[0],
      resultUris: outputUris,
      ...(narrationParts.length > 0 ? { textNarration: narrationParts.join('\n\n') } : {}),
      ...(thoughtSummaries.length > 0 ? { thoughtSummary: thoughtSummaries.join('\n\n') } : {}),
      ...(planImage.adjustment ? { planAdjustment: planImage.adjustment } : {}),
    };
  } catch (error: unknown) {
    const gatewayError = recordGatewayFailure('Image generation', jobId, error);

    if (!outputCompleted && outputUris.length > 0) {
      await deleteStorageOutputs(outputUris);
    }
    await safeDbUpdate(jobId, {
      status: 'failed',
      error: gatewayError.message,
      errorCode: gatewayError.code,
    });
    if (!outputCompleted) {
      try {
        await finalizeOperationReservation({ userId, operationId: costReservationId, outcome: 'VOIDED' });
      } catch {
        console.error('[generateImageV3] Failed to release cost reservation', { jobId });
      }
    }
    throw gatewayError;
  }
}
