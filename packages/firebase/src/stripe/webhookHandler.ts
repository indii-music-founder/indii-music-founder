/**
 * Firebase Cloud Function: Stripe Webhook Handler
 *
 * Handles Stripe webhook events to keep subscriptions in sync.
 */

// The code lives in ./webhookHandler/ (split by scripts/codemods/split-module.mjs to keep
// files under the line budget). This file keeps the module's public API.
export {
    emitSaleConversion,
} from './webhookHandler/part1';
export {
    stripeWebhook,
} from './webhookHandler/part2';
