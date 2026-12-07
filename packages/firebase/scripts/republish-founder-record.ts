/**
 * ONE-OFF ADMIN SCRIPT — republish the public founder record.
 *
 * Rebuilds founders_meta/summary.founders from every founders/{uid} document,
 * the same way activateFounderPass does on each activation: seat, name,
 * joinedAt, verificationHash and agreementVersion, never the uid. Run it once
 * after the record moved off the git repository, so entries written before
 * that (seat 1's 2026-08-20 backfill has no hash in the summary) appear at
 * indii.music/founders. Leaves `count` alone. Safe to run again.
 *
 * DRY RUN:  npx tsx scripts/republish-founder-record.ts
 * WRITE:    npx tsx scripts/republish-founder-record.ts --write
 * Requires Application Default Credentials for the Firebase project.
 */
import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { parsePublicFounders } from '@indii/shared';

async function main() {
    const write = process.argv.includes('--write');
    if (admin.apps.length === 0) admin.initializeApp();
    const db = admin.firestore();

    const founders = await db.collection('founders').get();
    const publicFounders = parsePublicFounders({ founders: founders.docs.map((founderDoc) => founderDoc.data()) });
    const skipped = founders.size - publicFounders.length;

    console.log(`founders/{uid} documents: ${founders.size}; publishable: ${publicFounders.length}; left out (malformed or duplicate seat): ${skipped}`);
    for (const record of publicFounders) {
        console.log(`  seat ${record.seat}: ${record.name} (${record.joinedAt}) ${record.verificationHash.slice(0, 12)}…`);
    }

    if (!write) {
        console.log('Dry run: nothing written. Re-run with --write to publish.');
        return;
    }
    await db.collection('founders_meta').doc('summary').set(
        { founders: publicFounders, updatedAt: FieldValue.serverTimestamp() },
        { merge: true },
    );
    console.log('Published founders_meta/summary.founders.');
}

main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
