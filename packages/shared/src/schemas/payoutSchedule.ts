import { z } from 'zod';

/**
 * Payout schedule for one release (BOS plan §4.1). The owner chooses how often
 * collaborators are paid and the smallest amount worth sending. Who is paid,
 * and how much of each track, is NOT copied here: the locked admin ledger
 * receipt of each track stays the only authority, so a schedule cannot drift
 * from what people signed. The schedule records which receipts it was checked
 * against and the payees they name. Written only by the server.
 */

export const PAYOUT_CADENCES = ['on_statement', 'monthly', 'quarterly'] as const;
export const PayoutCadenceSchema = z.enum(PAYOUT_CADENCES);
export type PayoutCadence = z.infer<typeof PayoutCadenceSchema>;

/** $1,000,000 in micros: a typo guard, not a business limit. */
export const MAX_MINIMUM_PAYOUT_MICROS = 1_000_000_000_000;

export const PayoutScheduleReceiptRefSchema = z
    .object({
        masterHash: z.string().min(1).max(200),
        ledgerReceiptId: z.string().regex(/^led_v1_[0-9a-f]{8,40}$/),
        isrc: z.string().max(16).optional(),
    })
    .strict();
export type PayoutScheduleReceiptRef = z.infer<typeof PayoutScheduleReceiptRefSchema>;

export const PayoutScheduleSchema = z
    .object({
        schemaVersion: z.literal('payout-schedule.v1'),
        ownerUid: z.string().min(1).max(128),
        releaseId: z.string().min(1).max(200),
        cadence: PayoutCadenceSchema,
        minimumPayoutMicros: z.number().int().min(0).max(MAX_MINIMUM_PAYOUT_MICROS),
        receipts: z.array(PayoutScheduleReceiptRefSchema).min(1).max(200),
        /** Every account named on a recording share line of those receipts, sorted. */
        payeeUids: z.array(z.string().min(1).max(128)).min(1).max(200),
        createdAt: z.string().datetime(),
        updatedAt: z.string().datetime(),
    })
    .strict();
export type PayoutSchedule = z.infer<typeof PayoutScheduleSchema>;
