import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { doc, getDoc } from 'firebase/firestore';
import { INDII_BRAND } from '@shared/brand';
import {
  founderAgreementMessage,
  parsePublicFounders,
  type PublicFounderRecord,
} from '@shared/founders/publicFounderRecord';
import { db } from '../lib/firebase';

type Check = 'checking' | 'match' | 'mismatch' | 'unavailable';
interface Row { record: PublicFounderRecord; check: Check }
type PageState = { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; rows: Row[] };

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function checkRecord(record: PublicFounderRecord): Promise<Check> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return 'unavailable';
  const hash = await sha256Hex(founderAgreementMessage(record.name, record.agreementVersion, record.joinedAt));
  return hash === record.verificationHash ? 'match' : 'mismatch';
}

const CHECK_LABEL: Record<Check, string> = {
  checking: 'Checking…',
  match: 'Hash matches',
  mismatch: 'Hash does not match',
  unavailable: 'Not checked (browser has no SHA-256)',
};

/**
 * Public founder record: every founder seat with its agreement hash, each
 * recomputed in the visitor's browser from the published name, agreement
 * version and join time.
 */
export default function FoundersRecord() {
  const [state, setState] = useState<PageState>({ kind: 'loading' });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!db) throw new Error('Firestore is not configured');
      const snap = await getDoc(doc(db, 'founders_meta', 'summary'));
      const records = snap.exists() ? parsePublicFounders(snap.data()) : [];
      if (cancelled) return;
      setState({ kind: 'ready', rows: records.map((record) => ({ record, check: 'checking' as Check })) });
      const checks = await Promise.all(records.map(checkRecord));
      if (!cancelled) setState({ kind: 'ready', rows: records.map((record, i) => ({ record, check: checks[i]! })) });
    })().catch((error: unknown) => {
      console.error('[FoundersRecord] Could not load the founder record:', error);
      if (!cancelled) setState({ kind: 'error' });
    });
    return () => { cancelled = true; };
  }, []);

  return (
    <div className="min-h-screen bg-black text-white px-6 py-16 max-w-4xl mx-auto">
      <Link to="/" className="text-sm font-black tracking-tight text-white hover:text-[#FFB800] transition-colors">
        {INDII_BRAND.name}
      </Link>
      <h1 className="text-4xl font-bold mt-8 mb-4">Founder record</h1>
      <p className="text-gray-300 leading-relaxed mb-8">
        Every indii founder seat, as recorded by New Detroit Music LLC. Each entry carries the founder&apos;s
        agreement hash: SHA-256 of <code className="font-mono text-[#FFB800]">name|agreement version|join time</code>.
        This page recomputes each hash in your browser; you can check it yourself with any SHA-256 tool.
      </p>

      {state.kind === 'loading' && <p className="text-gray-400" role="status">Loading the founder record…</p>}
      {state.kind === 'error' && (
        <p className="text-gray-300" role="alert">The founder record could not be loaded. Please try again later.</p>
      )}
      {state.kind === 'ready' && state.rows.length === 0 && (
        <p className="text-gray-400">No founder seats have been recorded yet.</p>
      )}
      {state.kind === 'ready' && state.rows.length > 0 && (
        <ol className="space-y-4">
          {state.rows.map(({ record, check }) => (
            <li key={record.seat} className="rounded-lg border border-white/10 bg-white/[0.02] p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-semibold">
                  Seat #{record.seat} · {record.name}
                </p>
                <p className={check === 'mismatch' ? 'text-sm text-red-400' : check === 'match' ? 'text-sm text-emerald-400' : 'text-sm text-gray-400'}>
                  {CHECK_LABEL[check]}
                </p>
              </div>
              <dl className="mt-2 grid grid-cols-1 gap-1 text-xs text-gray-400 sm:grid-cols-[max-content_1fr] sm:gap-x-4">
                <dt>Joined</dt>
                <dd className="font-mono">{record.joinedAt}</dd>
                <dt>Agreement version</dt>
                <dd className="font-mono">{record.agreementVersion}</dd>
                <dt>Agreement hash</dt>
                <dd className="font-mono break-all">{record.verificationHash}</dd>
              </dl>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
