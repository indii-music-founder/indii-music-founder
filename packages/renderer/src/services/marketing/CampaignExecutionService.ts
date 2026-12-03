import { httpsCallable } from 'firebase/functions';
import { functions } from '@/services/firebase';
import {
    CampaignExecutionRequest,
    CampaignExecutionResponse,
} from '@/modules/marketing/schemas';

/**
 * Returns whether Cloud Functions are initialized for campaign queue execution.
 */
export function isCampaignExecutionAvailable(): boolean {
    return Boolean(functions);
}

/**
 * Queues a saved marketing campaign via the `executeCampaign` Cloud Function.
 */
export async function executeMarketingCampaign(
    payload: CampaignExecutionRequest,
): Promise<CampaignExecutionResponse> {
    const executeCampaign = httpsCallable<CampaignExecutionRequest, CampaignExecutionResponse>(
        functions,
        'executeCampaign',
    );
    const result = await executeCampaign(payload);
    return result.data;
}
