/**
 * Hands a packaged release to each distributor the artist chose (ISSUE-1772).
 *
 * Each distributor's adapter decides what is possible: an upload by SFTP for
 * access the distributor issued, or a checked release the artist uploads in
 * the distributor's own app. Nothing here claims more than the adapter did.
 */

import { importWithRetry } from '@/utils/dynamicImport';
import type { ExtendedGoldenMetadata } from '@/services/metadata/types';
import type { DistributorId, ReleaseAssets, ReleaseResult } from '@/services/distribution/types/distributor';

export type DistributorSendStatus = 'sent' | 'manual' | 'failed' | 'unsupported';

export interface DistributorSendOutcome {
    distributorId: DistributorId;
    name: string;
    status: DistributorSendStatus;
    message: string;
}

const SENT_STATUSES = new Set<ReleaseResult['status']>(['processing', 'pending_review', 'in_review', 'delivered', 'live']);

function errorText(result: ReleaseResult): string | undefined {
    const messages = (result.errors ?? []).map(error => error.message).filter(Boolean);
    return messages.length > 0 ? messages.join(' ') : undefined;
}

export function describeResult(distributorId: DistributorId, name: string, result: ReleaseResult): DistributorSendOutcome {
    if (result.success && SENT_STATUSES.has(result.status)) {
        const note = typeof result.metadata?.note === 'string' ? result.metadata.note : undefined;
        return { distributorId, name, status: 'sent', message: note ?? `Sent to ${name}.` };
    }
    if (result.status === 'ready_for_manual_submission') {
        return { distributorId, name, status: 'manual', message: errorText(result) ?? `Nothing was sent to ${name}. Upload the release in your ${name} account.` };
    }
    return { distributorId, name, status: 'failed', message: errorText(result) ?? `Sending to ${name} failed. Nothing was sent.` };
}

export async function sendReleaseToDistributors(
    releaseId: string,
    distributorIds: DistributorId[],
    metadata: ExtendedGoldenMetadata,
    assets: ReleaseAssets,
    displayName: (id: DistributorId) => string,
): Promise<DistributorSendOutcome[]> {
    const { DistributorService } = await importWithRetry(() => import('@/services/distribution/DistributorService'));

    return Promise.all(distributorIds.map(async (distributorId): Promise<DistributorSendOutcome> => {
        const adapter = DistributorService.getAdapter(distributorId);
        const name = adapter?.name ?? displayName(distributorId);
        if (!adapter) {
            return {
                distributorId,
                name,
                status: 'unsupported',
                message: `indii cannot send to ${name}. Nothing was sent; upload the release in your ${name} account.`,
            };
        }
        try {
            const result = await DistributorService.createRelease(distributorId, { ...metadata, id: releaseId }, assets);
            return describeResult(distributorId, name, result);
        } catch (error: unknown) {
            const reason = error instanceof Error ? error.message : 'unknown error';
            return { distributorId, name, status: 'failed', message: `Sending to ${name} failed (${reason}). Nothing was confirmed as sent.` };
        }
    }));
}
