import { afterAll, beforeAll, describe, it } from 'vitest';
import { initializeTestEnvironment, assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, limit, query, setDoc, where } from 'firebase/firestore';
import { readFileSync } from 'node:fs';

// The payment return notice (ISSUE-1828) confirms a marketplace purchase by
// asking for the buyer's own purchase with the Stripe session id. The record
// does not exist until the webhook lands, and a direct read of a missing
// purchase is refused, so the notice must use this query.

let environment: RulesTestEnvironment;
const SESSION = 'cs_test_buy1';

describe('marketplace purchase records (purchases/{sessionId})', () => {
  beforeAll(async () => {
    environment = await initializeTestEnvironment({ projectId: 'demo-purchases-rules', firestore: { host: '127.0.0.1', port: 8080, rules: readFileSync('packages/firebase/firestore.rules', 'utf8') } });
    await environment.withSecurityRulesDisabled(async context => {
      await setDoc(doc(context.firestore(), `purchases/${SESSION}`), {
        buyerId: 'buyer-1', sellerId: 'seller-1', productId: 'p1', amount: 500, currency: 'usd', status: 'completed', transactionId: SESSION,
      });
    });
  });
  afterAll(async () => { await environment?.cleanup(); });

  const as = (uid: string) => environment.authenticatedContext(uid, { firebase: { sign_in_provider: 'password' } }).firestore();
  const bySession = (db: ReturnType<typeof as>, buyerId: string, sessionId: string) =>
    query(collection(db, 'purchases'), where('buyerId', '==', buyerId), where('transactionId', '==', sessionId), limit(1));

  it("lets the buyer find their own purchase by session, before and after the webhook writes it", async () => {
    await assertSucceeds(getDocs(bySession(as('buyer-1'), 'buyer-1', SESSION)));
    await assertSucceeds(getDocs(bySession(as('buyer-1'), 'buyer-1', 'cs_test_not_written_yet')));
  });

  it('refuses a direct read of a purchase that does not exist yet, which is why the notice queries', async () => {
    await assertFails(getDoc(doc(as('buyer-1'), 'purchases/cs_test_not_written_yet')));
  });

  it('finds a cart line the same way: the webhook writes one purchase per line, keyed session_reservation', async () => {
    await environment.withSecurityRulesDisabled(async context => {
      await setDoc(doc(context.firestore(), `purchases/cs_test_cart1_res1`), {
        buyerId: 'buyer-1', sellerId: 'seller-2', productId: 'p2', quantity: 2, amount: 3000, currency: 'USD', status: 'completed', transactionId: 'cs_test_cart1', cartId: 'cart-1',
      });
    });
    const found = await assertSucceeds(getDocs(bySession(as('buyer-1'), 'buyer-1', 'cs_test_cart1')));
    if (found.size !== 1) throw new Error(`expected one cart line, got ${found.size}`);
  });

  it('keeps carts and reservations server-only: buyers can neither read nor write them', async () => {
    await environment.withSecurityRulesDisabled(async context => {
      await setDoc(doc(context.firestore(), 'marketplace_carts/cart-1'), { buyerId: 'buyer-1', status: 'reserved', totalCents: 3000 });
      await setDoc(doc(context.firestore(), 'marketplace_reservations/res1'), { buyerId: 'buyer-1', status: 'reserved', priceCents: 3000 });
    });
    await assertFails(getDoc(doc(as('buyer-1'), 'marketplace_carts/cart-1')));
    await assertFails(getDoc(doc(as('buyer-1'), 'marketplace_reservations/res1')));
    await assertFails(setDoc(doc(as('buyer-1'), 'marketplace_carts/cart-1'), { buyerId: 'buyer-1', status: 'completed', totalCents: 1 }));
    await assertFails(setDoc(doc(as('buyer-1'), 'purchases/cs_test_forged_res9'), { buyerId: 'buyer-1', status: 'completed', transactionId: 'cs_test_forged' }));
  });

  it("refuses the same query for someone else's purchases", async () => {
    await assertFails(getDocs(bySession(as('intruder'), 'buyer-1', SESSION)));
    await assertFails(getDocs(bySession(environment.unauthenticatedContext().firestore(), 'buyer-1', SESSION)));
  });
});
