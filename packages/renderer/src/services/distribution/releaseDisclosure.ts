import type { ExtendedGoldenMetadata } from '@/services/metadata/types';

export const RELEASE_DISCLOSURE_REQUIRED = 'Choose how this recording was made before preparing its release.';
export const FULLY_GENERATED_RECORDING_REFUSED = 'indii.music does not distribute fully AI-generated recordings. This release was not created.';

/** An unanswered question must never become a declaration on the artist's behalf. */
export function validateReleaseDisclosure(value: unknown): string | null {
    if (!value || typeof value !== 'object') return RELEASE_DISCLOSURE_REQUIRED;
    const disclosure = value as Partial<ExtendedGoldenMetadata['aiGeneratedContent']>;
    if (typeof disclosure.isFullyAIGenerated !== 'boolean' || typeof disclosure.isPartiallyAIGenerated !== 'boolean') return RELEASE_DISCLOSURE_REQUIRED;
    if (disclosure.isFullyAIGenerated) return FULLY_GENERATED_RECORDING_REFUSED;
    return null;
}
