import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Compass } from 'lucide-react';

interface NotFoundScreenProps {
    /** The address that names no page, shown back to the user. */
    path: string;
}

/**
 * Shown when a Studio address names no page (ISSUE-1806). Before this, an
 * unknown address silently showed whatever module was open last.
 */
export function NotFoundScreen({ path }: NotFoundScreenProps) {
    const navigate = useNavigate();

    return (
        <div className="flex min-h-full flex-col items-center justify-center gap-4 px-6 py-16 text-center">
            <Compass className="size-10 text-white/40" aria-hidden="true" />
            <h2 className="text-xl font-semibold text-white">This page doesn't exist</h2>
            <p className="max-w-sm text-sm text-white/60">
                Nothing in indii lives at <code className="rounded bg-white/10 px-1.5 py-0.5 text-white/80 break-all">{path}</code>.
                Check the address, or pick a page from the sidebar.
            </p>
            <button
                type="button"
                onClick={() => navigate('/')}
                className="mt-2 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-black hover:bg-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
            >
                Go to Home
            </button>
        </div>
    );
}
