import { z } from 'zod';

/**
 * What a collaborator sees (BOS plan §6.1): the split sheets they signed for
 * other artists, their own share lines on each, and payouts sent to them. The
 * server builds it from the signer's collaboration index, each owner's live
 * agreement and the owner's `payout.transfer_*` events naming the signer as
 * payee. Nothing here is estimated.
 */

/** Enough agreements for one collaborator's screen; more is reported as truncated. */
export const MAX_COLLABORATIONS = 50;
/** Payout events read per inviting artist. */
export const MAX_COLLABORATOR_PAYOUT_EVENTS = 100;

export const CollaborationIdSchema = z.string().min(1).max(200).regex(/^[A-Za-z0-9_-]+_agr_[0-9a-f]{40}$/);

const Count = z.number().int().nonnegative();
const IsoTime = z.string().datetime({ offset: true });

export const CollaboratorAgreementStatusSchema = z.enum([
  /** Signed by this collaborator; waiting on others. */
  'awaiting_others',
  /** Everyone signed: the split sheet is in effect. */
  'in_effect',
  /** The artist cancelled it before everyone signed, or restarted it, which clears earlier signatures. */
  'cancelled',
  /** The agreement could not be read. */
  'unavailable',
]);
export type CollaboratorAgreementStatus = z.infer<typeof CollaboratorAgreementStatusSchema>;

export const CollaboratorShareLineSchema = z.object({
  section: z.enum(['composition', 'recording']),
  role: z.string().min(1).max(200),
  /** 1,000,000 = 100% of that section. */
  shareBasisUnits: z.number().int().min(0).max(1_000_000),
}).strict();
export type CollaboratorShareLine = z.infer<typeof CollaboratorShareLineSchema>;

export const CollaboratorAgreementSchema = z.object({
  collaborationId: CollaborationIdSchema,
  agreementId: z.string().regex(/^agr_[0-9a-f]{40}$/),
  songTitle: z.string().max(500),
  holderName: z.string().min(1).max(200),
  signedAt: IsoTime,
  status: CollaboratorAgreementStatusSchema,
  signedCount: Count,
  signerCount: Count,
  shares: z.array(CollaboratorShareLineSchema),
  /** Present only when this one agreement was requested. */
  text: z.string().optional(),
  textHash: z.string().regex(/^[0-9a-f]{64}$/).optional(),
}).strict();
export type CollaboratorAgreement = z.infer<typeof CollaboratorAgreementSchema>;

export const CollaboratorPayoutSchema = z.object({
  payoutPeriod: z.string().min(1).max(40),
  amountMicros: z.number().int().nonnegative(),
  /** `sent`: Stripe accepted the transfer. `failed`: the latest attempt failed. */
  state: z.enum(['sent', 'failed']),
  attempt: z.number().int().positive(),
  occurredAt: IsoTime,
  /** Songs this collaborator signed for the artist who paid, so the payer is recognisable without exposing an id. */
  fromSongs: z.array(z.string().max(500)),
}).strict();
export type CollaboratorPayout = z.infer<typeof CollaboratorPayoutSchema>;

/**
 * Money staged for this collaborator that cannot be sent yet because their
 * payout account is missing or Stripe still needs details. Nothing is sent to
 * anyone in that batch until every payee can be paid.
 */
export const CollaboratorWaitingPayoutSchema = z.object({
  payoutPeriod: z.string().max(40),
  amountMicros: z.number().int().nonnegative(),
  reason: z.enum(['no_payout_account', 'payout_account_not_ready']),
  stagedAt: IsoTime,
  fromSongs: z.array(z.string().max(500)),
}).strict();
export type CollaboratorWaitingPayout = z.infer<typeof CollaboratorWaitingPayoutSchema>;

export const CollaboratorViewSchema = z.object({
  agreements: z.array(CollaboratorAgreementSchema),
  payouts: z.array(CollaboratorPayoutSchema),
  /** Staged amounts waiting on this collaborator's payout setup. */
  waiting: z.array(CollaboratorWaitingPayoutSchema).default([]),
  /** Whether a Stripe payout account is linked to this login. Linked is not the same as verified by Stripe. */
  payoutAccount: z.enum(['linked', 'not_linked']),
  truncated: z.boolean(),
}).strict();
export type CollaboratorView = z.infer<typeof CollaboratorViewSchema>;

export const CollaboratorViewRequestSchema = z.object({
  /** Ask for one agreement with its full signed text. */
  collaborationId: CollaborationIdSchema.optional(),
}).strict();
export type CollaboratorViewRequest = z.infer<typeof CollaboratorViewRequestSchema>;
