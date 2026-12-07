import { cn } from '@/lib/utils';

/**
 * Shared look for the phone remote (app.indii.music/mobile-remote).
 *
 * One accent — studio gold — marks the action that matters on each screen and
 * the current tab. Everything else is quiet: warm dark surfaces, sentence-case
 * labels, no glows. Green is kept for "connected" and "done", red for
 * recording, errors and emergencies, so those colors keep their meaning.
 */
export const remoteUi = {
    /** Raised surface for a group of related content. */
    card: 'rounded-2xl border border-white/[0.08] bg-[#1c1713]',
    /** Screen title (one per screen at most). */
    title: 'text-lg font-semibold text-stone-50',
    /** Heading for a group inside a screen. */
    sectionTitle: 'text-[15px] font-semibold text-stone-100',
    /** Small label above or beside content. */
    label: 'text-xs font-medium text-stone-400',
    body: 'text-sm text-stone-300 leading-relaxed',
    muted: 'text-xs text-stone-500 leading-relaxed',
    accentText: 'text-[#FFB800]',
    primaryButton:
        'inline-flex items-center justify-center gap-2 min-h-11 px-4 rounded-xl bg-[#FFB800] text-[#1A1205] text-sm font-semibold ' +
        'hover:bg-[#FFC933] active:bg-[#E6A600] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer ' +
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFB800]/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[#14100C]',
    secondaryButton:
        'inline-flex items-center justify-center gap-2 min-h-11 px-4 rounded-xl border border-white/10 bg-white/[0.04] text-sm font-medium text-stone-100 ' +
        'hover:bg-white/[0.08] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer ' +
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFB800]/60',
    iconButton:
        'inline-flex items-center justify-center size-11 shrink-0 rounded-xl text-stone-300 hover:text-white hover:bg-white/[0.06] ' +
        'disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFB800]/60',
    /** Square gold send / submit button that sits inside an input. */
    sendButton:
        'inline-flex items-center justify-center size-10 shrink-0 rounded-lg bg-[#FFB800] text-[#1A1205] hover:bg-[#FFC933] ' +
        'disabled:bg-white/[0.06] disabled:text-stone-500 disabled:cursor-not-allowed transition-colors cursor-pointer ' +
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFB800]/60',
    input:
        'w-full min-h-11 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 text-[15px] text-stone-100 placeholder:text-stone-500 ' +
        'focus:outline-none focus:border-[#FFB800]/60 disabled:opacity-50',
    /** Container for a row of mutually exclusive options. */
    segment: 'flex gap-1 p-1 rounded-xl bg-white/[0.04] border border-white/[0.06]',
    /** A neutral tile button (capture types, quick actions, shortcuts). */
    tile:
        'flex flex-col items-center justify-center gap-1.5 min-h-[68px] rounded-xl border border-white/[0.08] bg-[#1c1713] text-stone-200 ' +
        'hover:bg-[#241e18] active:bg-[#2b241d] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer ' +
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFB800]/60',
} as const;

/** One option inside {@link remoteUi.segment}. */
export function segmentItem(active: boolean, className?: string): string {
    return cn(
        'flex-1 inline-flex items-center justify-center gap-1.5 min-h-10 px-2 rounded-lg text-[13px] font-medium whitespace-nowrap transition-colors cursor-pointer',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFB800]/60',
        active ? 'bg-white/[0.10] text-stone-50' : 'text-stone-400 hover:text-stone-200',
        className,
    );
}

/** A selectable chip (style presets, aspect ratios, sleep timers). */
export function chip(active: boolean, className?: string): string {
    return cn(
        'inline-flex items-center justify-center gap-1.5 min-h-10 px-3.5 rounded-full border text-[13px] font-medium whitespace-nowrap transition-colors cursor-pointer',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFB800]/60 disabled:opacity-40 disabled:cursor-not-allowed',
        active
            ? 'border-[#FFB800]/60 bg-[#FFB800]/[0.12] text-[#FFD27A]'
            : 'border-white/10 bg-white/[0.03] text-stone-300 hover:border-white/20',
        className,
    );
}
