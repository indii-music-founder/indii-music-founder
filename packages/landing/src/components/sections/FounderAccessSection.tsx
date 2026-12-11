'use client';

import React from 'react';
import { motion } from 'framer-motion';
import { ArrowRight, Check } from 'lucide-react';
import { emitSystemPulse } from '../../three/signals';
import { getStudioUrl } from '../../lib/auth';

// Matches the Studio checkout's list and AGREEMENT_TERMS (packages/renderer/src/config/founders.ts).
const founderIncludes = [
  'Lifetime access to indii Studio with every Scale plan feature',
  "Scale's monthly intelligence allowance for your first 12 months",
  'After 12 months, your own Google key or credit packs for generation',
  '200 GB of storage',
  'The desktop app for macOS and Windows',
  'Guided Project White Glove© onboarding',
  'Your seat number and permanent Founding Owner recognition',
];

interface FounderAccessSectionProps {
  trackPreview: (location: string) => void;
}

export default function FounderAccessSection({ trackPreview }: FounderAccessSectionProps) {
  return (
    <section id="founder-access" data-system-section="founder-access" className="relative z-20 w-full overflow-hidden border-t border-white/10 bg-black">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_72%_45%,rgba(255,184,0,0.16),rgba(229,57,53,0.06)_40%,transparent_65%)]" />
      <div className="absolute right-[-12rem] top-1/2 h-[42rem] w-[42rem] -translate-y-1/2 rounded-full border border-amber-400/20">
        <div className="absolute inset-[16%] rounded-full border border-amber-400/10" />
        <div className="absolute inset-[34%] rounded-full bg-amber-400/10 blur-3xl" />
      </div>

      <div className="relative mx-auto max-w-[1500px] px-5 py-28 md:px-10 md:py-40">
        <div className="grid gap-14 lg:grid-cols-[1.15fr_0.85fr] lg:gap-24">
          <motion.div initial={{ opacity: 0, y: 25 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '-100px' }}>
            <div className="mb-6 font-mono text-[10px] font-bold uppercase tracking-[0.25em] text-[#FFB800] [text-shadow:0_0_12px_rgba(255,184,0,0.5)]">Founding Artist Beta / one-time software license</div>
            <h2 className="text-4xl sm:text-5xl md:text-6xl lg:text-[4.5rem] font-black leading-[1.02] tracking-[-0.045em] text-white">
              Founding Owner
              <span className="block text-[#FFB800] [text-shadow:0_0_45px_rgba(255,184,0,0.6)]">License.</span>
            </h2>
            <p className="mt-10 max-w-2xl text-lg leading-relaxed text-white/70 md:text-xl">
              Lifetime indii Studio access at the Scale level for one $2,500 payment, with Scale's allowance for your first 12 months and 200 GB of storage.
              Only 25 seats. This is a software purchase, not an investment or a promise of any financial return.
            </p>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, x: 25 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true, margin: '-80px' }}
            className="lacquer-card-gold relative overflow-hidden rounded-2xl p-8 shadow-[0_30px_90px_rgba(0,0,0,0.95)] backdrop-blur-2xl md:p-10"
          >
            <div className="absolute inset-x-0 top-0 h-[1px] specular-line-gold" />
            <div className="flex items-end justify-between border-b border-white/10 pb-7">
              <div>
                <div className="font-mono text-[9px] font-bold uppercase tracking-[0.2em] text-[#FFB800]">Founding Owner License</div>
                <div className="mt-2 text-5xl font-black tracking-[-0.055em] text-white [text-shadow:0_0_20px_rgba(255,255,255,0.2)]">$2,500</div>
              </div>
              <div className="rounded-full bg-white/[0.04] px-3.5 py-1.5 font-mono text-[9px] uppercase tracking-[0.18em] font-black text-amber-300 border border-amber-400/30">One-time purchase</div>
            </div>

            <div className="py-5">
              {founderIncludes.map((item) => (
                <div key={item} className="flex items-center gap-4 border-b border-white/8 py-4 text-sm font-medium text-white/85">
                  <Check size={16} className="text-[#FFB800] drop-shadow-[0_0_10px_rgba(255,184,0,0.8)]" />
                  {item}
                </div>
              ))}
            </div>

            <a
              href="#waitlist"
              onClick={() => {
                trackPreview('founder_access');
                emitSystemPulse('cta', 7, 1);
              }}
              onMouseEnter={() => emitSystemPulse('cta', 7, 0.5)}
              className="group mt-4 inline-flex w-full items-center justify-center gap-3 rounded-full bg-gradient-to-r from-[#FFD700] via-[#FFB800] to-[#E65100] px-8 py-5 text-base font-black text-black shadow-[0_0_40px_rgba(255,184,0,0.55),0_0_60px_rgba(229,57,53,0.3)] transition-all hover:scale-[1.02] hover:shadow-[0_0_60px_rgba(255,184,0,0.8),0_0_80px_rgba(229,57,53,0.5)]"
            >
              Get Founding Owner access
              <ArrowRight size={17} className="transition-transform group-hover:translate-x-1" />
            </a>
            <a
              href={getStudioUrl()}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-flex items-center justify-center gap-2 text-sm font-bold text-amber-200/80 transition-colors hover:text-white"
            >
              Log in
            </a>
            <p className="mt-5 text-xs leading-relaxed text-white/60">
              Join the waitlist first. The 25 Founding Owner seats are offered during the beta, first come, first served. If you use indii
              for your music business, the purchase may qualify as a business software expense. Tax treatment depends on your circumstances; confirm it with
              your tax professional.
            </p>
          </motion.div>
        </div>

        <div className="mt-20 grid gap-6 border-y border-amber-400/20 py-8 text-sm leading-relaxed text-white/45 md:grid-cols-3">
          <p>
            <span className="mb-2 block font-mono text-[9px] uppercase tracking-[0.2em] text-amber-400">What you are buying</span>
            Lifetime software access, guided onboarding, and the Founding Owner benefits listed above.
          </p>
          <p>
            <span className="mb-2 block font-mono text-[9px] uppercase tracking-[0.2em] text-amber-400">What you are not buying</span>
            Equity, profit participation, a security, or any right to a financial return.
          </p>
          <p>
            <span className="mb-2 block font-mono text-[9px] uppercase tracking-[0.2em] text-amber-400">After the first 12 months</span>
            Your access stays. Generation then runs on your own Google key or on credit packs you buy as needed.
          </p>
        </div>
      </div>
    </section>
  );
}
