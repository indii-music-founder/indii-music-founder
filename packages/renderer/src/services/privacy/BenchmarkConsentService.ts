import { httpsCallable } from 'firebase/functions';
import { BenchmarkConsentStateSchema, type BenchmarkConsentState } from '@indii/shared';
import { functions } from '@/services/firebase';

/**
 * The account's opt-in to anonymous benchmarks across artists (BOS plan §6.2).
 * The server stamps the consent version and keeps the history; a reply that
 * does not match the shared schema is treated as a failure, never as a choice.
 */

async function call(name: 'getBenchmarkConsent' | 'setBenchmarkConsent', data: object): Promise<BenchmarkConsentState> {
    const result = await httpsCallable<object, unknown>(functions, name)(data);
    const parsed = BenchmarkConsentStateSchema.safeParse(result.data);
    if (!parsed.success) throw new Error(`${name} returned an unexpected shape.`);
    return parsed.data;
}

export const BenchmarkConsentService = {
    load: (): Promise<BenchmarkConsentState> => call('getBenchmarkConsent', {}),
    save: (optIn: boolean): Promise<BenchmarkConsentState> => call('setBenchmarkConsent', { optIn }),
};
