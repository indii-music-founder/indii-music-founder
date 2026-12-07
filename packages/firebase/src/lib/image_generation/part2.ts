// Part 2 of 2 of image_generation.ts, split by scripts/codemods/split-module.mjs.
// Import it through image_generation, not directly.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import { GenerateImageRequestSchema, EditImageRequestSchema } from '../image';
import { arcjetKey } from '../../config/secrets';
import { protectAuthenticatedApiRequest } from '../../functions/security/arcjet';
import { requireVerifiedCreativeAdmission } from '../../functions/creative/legacyAdmission';
import { checkOperationBudget, finalizeOperationReservation } from '../../functions/billing/enforceOperationCost';
import { entitlementTierToBudgetTier } from '../../functions/auth/entitlements';
import { assertLegacyGenerateRequestSize, assertOwnedLegacyEditInputs, type EditResponse, estimateLegacyImageEditCost, estimateLegacyImageGenerationCost, type GenerateResponse, service } from './part1';

/**
 * Cloud Function: Text-to-Image Generation (V3)
 * 
 * Scalable entry point for generating images with Gemini 3.1+.
 * Enforces authentication, rate limits, and schema validation.
 */
export const generateImageV3Fn = () => onCall(
    {
        region: "us-central1",
        secrets: [arcjetKey],
        enforceAppCheck: false,
        timeoutSeconds: 120,
        // Bumped to 1GiB: Pro 4K generation + long-context history needs parity with editImageFn
        memory: "1GiB",
        cpu: 'gcf_gen1',
        concurrency: 1,
    },
    async (request) => {
        const { userId, entitlement } = await requireVerifiedCreativeAdmission(request, 'legacy-generate-image');
        if (request.rawRequest) {
            const protection = await protectAuthenticatedApiRequest(request.rawRequest, {
                userId,
                policy: 'verified-free',
                operationId: `legacy-image-generate-admission:${crypto.randomUUID()}`,
            });
            if (!protection.allowed) {
                const code = protection.status === 429 ? 'resource-exhausted' : 'unavailable';
                throw new HttpsError(code, protection.message);
            }
        }

        // 2. Validate Input
        const validation = GenerateImageRequestSchema.safeParse(request.data);
        if (!validation.success) {
            throw new HttpsError(
                "invalid-argument",
                `Validation failed: ${validation.error.issues.map(i => i.message).join(", ")}`
            );
        }

        assertLegacyGenerateRequestSize(validation.data);
        const reservation = await checkOperationBudget({
            userId,
            entitlementTier: entitlementTierToBudgetTier(entitlement.tier),
            operationType: 'image',
            estimatedCost: estimateLegacyImageGenerationCost(validation.data),
            operationId: `legacy-image-generate-${crypto.randomUUID()}`,
            metadata: {
                legacyCompatibility: true,
                imageSize: validation.data.imageSize ?? '1k',
                model: validation.data.model ?? 'fast',
                count: validation.data.count ?? 1,
            },
        });
        if (!reservation.allowed || !reservation.operationId) {
            throw new HttpsError('resource-exhausted', 'Image generation is unavailable because the account budget or safety limit has been reached.');
        }

        // Once the provider call starts, settle the reservation even if it fails;
        // requests rejected before provider execution never reserve capacity.
        let result: GenerateResponse;
        try {
            result = await service.generate(validation.data);
        } catch (error) {
            await finalizeOperationReservation({ userId, operationId: reservation.operationId, outcome: 'SETTLED' });
            throw error;
        }
        await finalizeOperationReservation({ userId, operationId: reservation.operationId, outcome: 'SETTLED' });
        return result;
    });

/**
 * Cloud Function: Image Editing (Inpainting/Outpainting)
 * 
 * Scalable entry point for editing images using Gemini.
 * Supports reference images, masks, and iterative turns.
 */
export const editImageFn = () => onCall(
    {
        region: "us-central1",
        secrets: [arcjetKey],
        enforceAppCheck: false,
        timeoutSeconds: 120,
        memory: "1GiB", // Bumped from 512MiB — editing with references + 4K can exceed 512MiB
        cpu: 'gcf_gen1',
        concurrency: 1,
    },
    async (request) => {
        const { userId, entitlement } = await requireVerifiedCreativeAdmission(request, 'legacy-edit-image');
        if (request.rawRequest) {
            const protection = await protectAuthenticatedApiRequest(request.rawRequest, {
                userId,
                policy: 'verified-free',
                operationId: `legacy-image-edit-admission:${crypto.randomUUID()}`,
            });
            if (!protection.allowed) {
                const code = protection.status === 429 ? 'resource-exhausted' : 'unavailable';
                throw new HttpsError(code, protection.message);
            }
        }

        // 2. Validate Input
        const validation = EditImageRequestSchema.safeParse(request.data);
        if (!validation.success) {
            throw new HttpsError(
                "invalid-argument",
                `Validation failed: ${validation.error.issues.map(i => i.message).join(", ")}`
            );
        }
        assertOwnedLegacyEditInputs(userId, validation.data);
        const reservation = await checkOperationBudget({
            userId,
            entitlementTier: entitlementTierToBudgetTier(entitlement.tier),
            operationType: 'image',
            estimatedCost: estimateLegacyImageEditCost(validation.data),
            operationId: `legacy-image-edit-${crypto.randomUUID()}`,
            metadata: {
                legacyCompatibility: true,
                hasInlineInput: Boolean(validation.data.image || validation.data.mask || validation.data.referenceImage),
                referenceCount: validation.data.referenceImageUris?.length ?? validation.data.referenceImages?.length ?? 0,
                imageSize: validation.data.imageSize ?? '1k',
            },
        });
        if (!reservation.allowed || !reservation.operationId) {
            throw new HttpsError('resource-exhausted', 'Image edit is unavailable because the account budget or safety limit has been reached.');
        }

        // 3. Delegate to Service
        let result: EditResponse;
        let providerAttempted = false;
        try {
            providerAttempted = true;
            result = await service.edit(validation.data);
        } catch (error: unknown) {
            await finalizeOperationReservation({
                userId,
                operationId: reservation.operationId,
                outcome: providerAttempted ? 'SETTLED' : 'VOIDED',
            });
            if (error instanceof HttpsError) {
                throw error;
            }
            const message = error instanceof Error ? error.message : String(error);
            logger.error("[editImage] Image edit service failed", {
                message,
                userId,
                hasMask: Boolean(validation.data.maskUri),
                hasReference: Boolean(validation.data.referenceImageUri),
                model: validation.data.model,
            });
            throw new HttpsError(
                "internal",
                message && message !== "internal"
                    ? `Creative image edit failed: ${message}`
                    : "Creative image edit failed inside the image service."
            );
        }
        await finalizeOperationReservation({ userId, operationId: reservation.operationId, outcome: 'SETTLED' });

        // Map to candidates format for frontend compatibility
        const candidates = [
            {
                content: {
                    parts: [
                        {
                            inlineData: {
                                mimeType: result.mimeType,
                                data: result.base64
                            }
                        }
                    ]
                }
            }
        ];

        return {
            candidates,
            textNarration: result.textNarration,
            thoughtSignature: result.thoughtSignature,
            groundingMetadata: result.groundingMetadata,
            aiMetadata: result.aiMetadata,
            aiGenerationInfo: result.aiGenerationInfo
        };
    });
