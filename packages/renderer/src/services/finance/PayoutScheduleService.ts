import { doc, getDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { PayoutScheduleSchema, type PayoutCadence, type PayoutSchedule } from '@indii/shared';
import { db, functions } from '@/services/firebase';

/**
 * Client for release payout schedules (BOS plan §4.1). The server
 * (`packages/firebase/src/functions/finance/savePayoutSchedule.ts`) decides
 * whether a schedule may exist: every track locked, every recording share
 * signed with an indii account. This only reads it and asks the server to save.
 */

export interface SavePayoutScheduleRequest {
    releaseId: string;
    cadence: PayoutCadence;
    minimumPayoutMicros: number;
}

export interface SavePayoutScheduleResponse {
    releaseId: string;
    cadence: PayoutCadence;
    minimumPayoutMicros: number;
    payeeUids: string[];
    trackCount: number;
    created: boolean;
}

/** The saved schedule, or null when none exists. A stored record that fails the schema is an error, not "none". */
export async function readPayoutSchedule(ownerUid: string, releaseId: string): Promise<PayoutSchedule | null> {
    const snap = await getDoc(doc(db, 'users', ownerUid, 'payout_schedules', releaseId));
    if (!snap.exists()) return null;
    return PayoutScheduleSchema.parse(snap.data());
}

export async function savePayoutSchedule(request: SavePayoutScheduleRequest): Promise<SavePayoutScheduleResponse> {
    const call = httpsCallable<SavePayoutScheduleRequest, SavePayoutScheduleResponse>(functions, 'savePayoutSchedule');
    return (await call(request)).data;
}

/**
 * Whole dollars and cents typed by the owner → exact micros, without float
 * multiplication. Returns null for anything that is not a plain amount.
 */
export function dollarsToMicros(input: string): number | null {
    const match = /^\s*\$?\s*(\d{1,7})(?:\.(\d{1,2}))?\s*$/.exec(input);
    if (!match) return null;
    const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
    return cents * 10_000;
}

export function microsToDollars(micros: number): string {
    const cents = Math.round(micros / 10_000);
    return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}
