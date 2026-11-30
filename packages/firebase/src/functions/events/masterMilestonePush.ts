import * as admin from 'firebase-admin';
import type { MusicDomainEvent, MusicEventDelivery } from '@indii/shared';
import type { DomainEventConsumer } from './domainEventRelay';
import { sendMobilePush, type MobilePushResult } from '../remote/mobilePushNotifications';

/**
 * First domain event consumer (owner-approved 2026-11-29; BOS plan §2.3).
 *
 * Sends a phone push to the artist's registered iOS/Android devices when one of
 * their masters becomes distribution-ready, or becomes blocked and needs
 * attention. Every other lifecycle step is filtered out before a delivery is
 * created. The push carries no internal reasons, hashes, or URLs beyond the
 * app link.
 *
 * Delivery is at-least-once, so each push first claims a server-only receipt
 * (`users/{uid}/push_receipts/{idempotencyKey}`, default-deny in rules). A
 * claimed receipt means the push was sent; a failed send releases the claim so
 * the retry can send it.
 */

export const MASTER_MILESTONE_PUSH_CONSUMER_ID = 'master-milestone-push';
const APP_URL = 'https://app.indii.music/mobile-remote';

const MILESTONES = {
    DISTRIBUTION_READY: {
        title: 'Release ready to distribute',
        body: 'Your master passed every check and is ready to send to stores.',
    },
    ADMIN_BLOCKED: {
        title: 'Your release needs attention',
        body: 'Something is stopping your master from going out. Open indii to see what to fix.',
    },
} as const;

type Milestone = keyof typeof MILESTONES;

function milestoneOf(event: MusicDomainEvent): Milestone | null {
    if (event.eventType !== 'master.lifecycle_changed') return null;
    const to = event.details['to'];
    return to === 'DISTRIBUTION_READY' || to === 'ADMIN_BLOCKED' ? to : null;
}

export function masterMilestoneNotice(event: MusicDomainEvent): { title: string; body: string; url: string } | null {
    const milestone = milestoneOf(event);
    return milestone ? { ...MILESTONES[milestone], url: APP_URL } : null;
}

interface ReceiptReference {
    create(data: Record<string, unknown>): Promise<unknown>;
    delete(): Promise<unknown>;
}

export interface MasterMilestonePushDeps {
    receipt(uid: string, idempotencyKey: string): ReceiptReference;
    send(uid: string, notice: { title: string; body: string; url: string }, tag: string): Promise<MobilePushResult>;
    now(): Date;
}

const defaultDeps: MasterMilestonePushDeps = {
    receipt: (uid, idempotencyKey) => admin.firestore().doc(`users/${uid}/push_receipts/${idempotencyKey}`),
    send: sendMobilePush,
    now: () => new Date(),
};

function isAlreadyExists(error: unknown): boolean {
    const code = (error as { code?: unknown } | null)?.code;
    return code === 6 || code === 'already-exists' || code === 'ALREADY_EXISTS';
}

export function createMasterMilestonePushConsumer(deps: MasterMilestonePushDeps = defaultDeps): DomainEventConsumer {
    return {
        id: MASTER_MILESTONE_PUSH_CONSUMER_ID,
        eventTypes: ['master.lifecycle_changed'],
        accepts: event => milestoneOf(event) !== null,
        async handle(delivery: MusicEventDelivery, { uid }) {
            const notice = masterMilestoneNotice(delivery.event);
            if (!notice) return;

            const receipt = deps.receipt(uid, delivery.idempotencyKey);
            try {
                await receipt.create({
                    consumerId: MASTER_MILESTONE_PUSH_CONSUMER_ID,
                    eventId: delivery.event.eventId,
                    claimedAt: deps.now().toISOString(),
                });
            } catch (error) {
                if (isAlreadyExists(error)) return; // already sent by an earlier attempt
                throw error;
            }

            let result: MobilePushResult;
            try {
                result = await deps.send(uid, notice, `master-milestone-${delivery.deliveryId}`);
            } catch (error) {
                await receipt.delete();
                throw error;
            }
            // Nothing reached a device and the failures look temporary: release and retry.
            if (result.attempted > 0 && result.delivered === 0 && result.retryableFailures > 0) {
                await receipt.delete();
                throw new Error(`Push to ${result.attempted} device(s) failed with retryable errors.`);
            }
        },
    };
}
