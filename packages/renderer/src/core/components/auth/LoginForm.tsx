import { STUDIO_TERMS_PATH, STUDIO_TERMS_VERSION } from '@/services/legal/termsAcceptance';
import React, { useState, useEffect } from 'react';
import { useStore } from '@/core/store';
import { useShallow } from 'zustand/react/shallow';
import { Loader2, Mail, Lock, LogIn, User, UserPlus, Calendar, ArrowLeft, CheckCircle2 } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { isFirebaseE2EMockEnabled } from '@/utils/e2eMode';
import { flushFounderFunnelQueue, trackFounderFunnelEvent } from '@/services/founders/founderFunnel';
import { INDII_BRAND } from '@shared/brand';
import { authContextNotice } from '@/core/components/auth/authContextNotice';

/**
 * Item 305: COPPA Age Gate Utility
 * Calculate age from date of birth string. Returns -1 if invalid.
 */
function normalizeDateOfBirth(input: string): string | null {
    const trimmed = input.trim();
    const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    const usMatch = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(trimmed);

    const year = isoMatch?.[1] ?? usMatch?.[3];
    const month = isoMatch?.[2] ?? usMatch?.[1];
    const day = isoMatch?.[3] ?? usMatch?.[2];
    if (!year || !month || !day) return null;

    const monthNumber = Number(month);
    const dayNumber = Number(day);
    if (monthNumber < 1 || monthNumber > 12 || dayNumber < 1 || dayNumber > 31) {
        return null;
    }

    const normalized = `${year}-${monthNumber.toString().padStart(2, '0')}-${dayNumber.toString().padStart(2, '0')}`;
    const parsed = new Date(`${normalized}T00:00:00`);
    if (
        Number.isNaN(parsed.getTime()) ||
        parsed.getFullYear() !== Number(year) ||
        parsed.getMonth() + 1 !== monthNumber ||
        parsed.getDate() !== dayNumber
    ) {
        return null;
    }

    return normalized;
}

function calculateAge(dateOfBirth: string): number {
    const normalizedDob = normalizeDateOfBirth(dateOfBirth);
    if (!normalizedDob) return -1;

    const dob = new Date(`${normalizedDob}T00:00:00`);
    if (isNaN(dob.getTime())) return -1;
    const today = new Date();
    let age = today.getFullYear() - dob.getFullYear();
    const monthDiff = today.getMonth() - dob.getMonth();
    if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < dob.getDate())) {
        age--;
    }
    return age;
}

type AuthView = 'signin' | 'signup' | 'forgot-password';

const FOUNDER_MODULES = ['Boardroom', 'Creative', 'Video', 'Distribution', 'Finance', 'Legal'];

export default function LoginForm() {
    const {
        loginWithEmail,
        signUpWithEmail,
        loginAsGuest,
        resetPassword,
        authLoading,
        authError,
        isSignUpMode,
        passwordResetSent,
        setSignUpMode,
        clearAuthError,
    } = useStore(useShallow(state => ({
        loginWithEmail: state.loginWithEmail,
        signUpWithEmail: state.signUpWithEmail,
        loginAsGuest: state.loginAsGuest,
        resetPassword: state.resetPassword,
        authLoading: state.authLoading,
        authError: state.authError,
        isSignUpMode: state.isSignUpMode,
        passwordResetSent: state.passwordResetSent,
        setSignUpMode: state.setSignUpMode,
        clearAuthError: state.clearAuthError,
    })));
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [dateOfBirth, setDateOfBirth] = useState('');
    const [termsAccepted, setTermsAccepted] = useState(false);
    const [isForgotPassword, setIsForgotPassword] = useState(false);
    const legalOrigin = window.location.protocol === 'file:' ? 'https://app.indii.music' : '';
    const showGuestLogin = isFirebaseE2EMockEnabled();
    const contextNotice = typeof window === 'undefined' ? null : authContextNotice(window.location.pathname, window.location.hash);
    const isFounderSource = typeof window !== 'undefined' &&
        (window.location.search.includes('source=founder') ||
         window.location.hostname.startsWith('founder'));

    useEffect(() => {
        if (!isFounderSource || typeof window === 'undefined') return;
        try {
            localStorage.setItem('indii_founder_preview_pending', 'true');
            localStorage.setItem('indii_founder_funnel_active', 'true');
        } catch {
            // localStorage may be unavailable in private browsing contexts.
        }
    }, [isFounderSource]);

    useEffect(() => {
        flushFounderFunnelQueue();
        if (isFounderSource) {
            void trackFounderFunnelEvent('founder_auth_viewed', {
                variant: isForgotPassword ? 'forgot-password' : (isSignUpMode ? 'signup' : 'signin'),
                surface: 'renderer_login',
            });
        }
    }, [isFounderSource, isForgotPassword, isSignUpMode]);

    useEffect(() => {
        if (isFounderSource || typeof window === 'undefined') return;
        try {
            localStorage.removeItem('indii_founder_preview_pending');
            localStorage.removeItem('indii_founder_funnel_active');
        } catch {
            // localStorage may be unavailable in private browsing contexts.
        }
    }, [isFounderSource]);

    // Derive the view from store state + local forgot-password flag
    const view: AuthView = isForgotPassword ? 'forgot-password' : isSignUpMode ? 'signup' : 'signin';

    // Sync URL path to store on mount (external system → React)
    useEffect(() => {
        const path = window.location.pathname;
        if (path === '/signup' || path === '/register') {
            setSignUpMode(true);
        } else if (path === '/signin' || path === '/login') {
            setSignUpMode(false);
        }
    }, [setSignUpMode]);

    // Clear any startup timeout error on mount so the user isn't greeted with a false-alarm warning banner
    useEffect(() => {
        if (authError?.includes('timed out')) {
            clearAuthError();
        }
    }, [authError, clearAuthError]);

    const switchView = (newView: AuthView) => {
        clearAuthError();
        setIsForgotPassword(newView === 'forgot-password');
        if (newView === 'signup') {
            setSignUpMode(true);
        } else if (newView === 'signin') {
            setSignUpMode(false);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        // ── Forgot Password view ──────────────────────────────────────
        if (view === 'forgot-password') {
            if (!email) return;
            await resetPassword(email);
            return;
        }

        if (!email || !password) return;

        if (isSignUpMode) {
            if (!termsAccepted) {
                useStore.setState({ authError: 'Read and agree to the Terms of Service before creating an account.' });
                return;
            }
            // COPPA Age Gate (Item 305)
            if (!dateOfBirth) {
                useStore.setState({ authError: 'Date of birth is required to create an account.' });
                return;
            }
            const normalizedDob = normalizeDateOfBirth(dateOfBirth);
            const age = normalizedDob ? calculateAge(normalizedDob) : -1;
            if (age < 0) {
                useStore.setState({ authError: 'Please enter a valid date of birth as MM/DD/YYYY or YYYY-MM-DD.' });
                return;
            }
            if (age < 13) {
                useStore.setState({ authError: 'You must be at least 13 years old to create an account (COPPA compliance).' });
                return;
            }

            if (password !== confirmPassword) {
                useStore.setState({ authError: 'Passwords do not match.' });
                return;
            }
            if (password.length < 6) {
                useStore.setState({ authError: 'Password must be at least 6 characters.' });
                return;
            }
            try {
                if (isFounderSource) {
                    await trackFounderFunnelEvent('founder_auth_submitted', {
                        variant: 'signup',
                        surface: 'renderer_login',
                    });
                }
                await signUpWithEmail(email, password, { accepted: termsAccepted, version: STUDIO_TERMS_VERSION });
                if (isFounderSource) {
                    await trackFounderFunnelEvent('founder_auth_completed', {
                        variant: 'signup',
                        surface: 'renderer_login',
                    });
                }
            } catch (_err: unknown) {
                // Error handled by store
            }
        } else {
            try {
                if (isFounderSource) {
                    await trackFounderFunnelEvent('founder_auth_submitted', {
                        variant: 'login',
                        surface: 'renderer_login',
                    });
                }
                await loginWithEmail(email, password);
                if (isFounderSource) {
                    await trackFounderFunnelEvent('founder_auth_completed', {
                        variant: 'login',
                        surface: 'renderer_login',
                    });
                }
            } catch (_err: unknown) {
                // Error handled by store
            }
        }
    };


    const termsCheckbox = isSignUpMode && (
        <label className="flex items-start gap-3 text-sm text-gray-300">
            <input type="checkbox" checked={termsAccepted} onChange={event => setTermsAccepted(event.target.checked)} required className="mt-1" />
            <span>
                I agree to the <a href={legalOrigin + STUDIO_TERMS_PATH} target="_blank" rel="noopener noreferrer" className="underline">Terms of Service</a>
                {' '}and have read the <a href={legalOrigin + '/privacy'} target="_blank" rel="noopener noreferrer" className="underline">Privacy Policy</a>.
            </span>
        </label>
    );

    return (
        <div className="relative flex min-h-[100dvh] w-full flex-col items-center overflow-x-hidden overflow-y-auto bg-black px-4 py-4 text-white sm:py-8">
            {/* Background Aesthetics */}
            <div className="absolute inset-0 bg-linear-to-br from-green-900/20 via-black to-blue-900/20 pointer-events-none" />
            <div className="absolute top-[-10%] left-[-10%] w-[40%] h-[40%] bg-green-600/10 blur-[120px] rounded-full animate-pulse" />
            <div className="absolute bottom-[-10%] right-[-10%] w-[40%] h-[40%] bg-blue-600/10 blur-[120px] rounded-full animate-pulse-slow" />

            <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                className="relative z-10 my-auto w-full max-w-md rounded-3xl border border-white/10 bg-white/5 p-5 shadow-[0_0_80px_rgba(0,0,0,0.5)] backdrop-blur-2xl sm:p-8"
            >
                <div className="mb-6 text-center sm:mb-8">
                    <motion.h1
                        initial={{ scale: 0.9 }}
                        animate={{ scale: 1 }}
                        className="mb-2 text-2xl font-black tracking-tighter"
                    >
                        indii<span className="text-dept-creative">.music</span>
                    </motion.h1>
                    <p className="mb-2 text-gray-500 font-mono text-xs tracking-[0.14em]">{INDII_BRAND.tagline}</p>
                    <p className="text-gray-400 font-mono text-xs uppercase tracking-[0.2em]">Founders Release • v2.0</p>
                </div>

                {isFounderSource && (
                    <section className="mb-6 rounded-2xl border border-amber-500/20 bg-amber-500/5 p-4 text-left">
                        <div className="inline-flex items-center gap-2 rounded-full border border-amber-500/20 bg-black/30 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.2em] text-amber-300">
                            <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                            Founder Preview
                        </div>
                        <p className="mt-4 text-sm leading-6 text-gray-200">
                            Guided walkthrough entry. Sign in to meet indii—the conductor and the orchestra working as one system.
                        </p>
                        <div className="mt-4 flex flex-wrap gap-2">
                            {FOUNDER_MODULES.map((moduleName) => (
                                <span
                                    key={moduleName}
                                    className="inline-flex items-center rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] font-medium text-gray-300"
                                >
                                    {moduleName}
                                </span>
                            ))}
                        </div>
                        <p className="mt-4 text-xs leading-5 text-gray-500">
                            After sign-in: guided walkthrough, Boardroom access, and the founder preview path.
                        </p>
                    </section>
                )}

                {contextNotice && (
                    <p role="note" className="mb-6 rounded-2xl border border-white/10 bg-white/5 p-4 text-left text-sm leading-6 text-gray-200">
                        {contextNotice}
                    </p>
                )}

                {/* ── Forgot Password View ────────────────────────────────── */}
                <AnimatePresence mode="wait">
                    {view === 'forgot-password' ? (
                        <motion.div
                            key="forgot-password"
                            initial={{ opacity: 0, x: 20 }}
                            animate={{ opacity: 1, x: 0 }}
                            exit={{ opacity: 0, x: -20 }}
                            transition={{ duration: 0.2 }}
                        >
                            <button
                                type="button"
                                onClick={() => switchView('signin')}
                                className="flex items-center gap-1.5 text-sm text-gray-400 hover:text-white transition-colors mb-6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-400/60 focus-visible:ring-offset-2 focus-visible:ring-offset-black rounded-md px-1"
                            >
                                <ArrowLeft className="w-4 h-4" />
                                Back to Sign In
                            </button>

                            <h2 className="text-lg font-bold mb-1">Reset Your Password</h2>
                            <p className="text-sm text-gray-400 mb-6">
                                Enter your email and we&apos;ll send you a link to reset your password.
                            </p>

                            {passwordResetSent ? (
                                <motion.div
                                    initial={{ opacity: 0, scale: 0.95 }}
                                    animate={{ opacity: 1, scale: 1 }}
                                    className="flex flex-col items-center gap-3 p-6 bg-green-500/10 border border-green-500/20 rounded-2xl text-center"
                                >
                                    <CheckCircle2 className="w-10 h-10 text-green-400" />
                                    <p className="text-sm text-green-300 font-medium">
                                        If an account exists for <strong className="text-green-200">{email}</strong>,
                                        you&apos;ll receive a password reset link shortly.
                                    </p>
                                    <p className="text-xs text-gray-500">Check your spam folder if you don&apos;t see it.</p>
                                </motion.div>
                            ) : (
                                <form onSubmit={handleSubmit} className="space-y-4">
                                    <div className="space-y-2">
                                        <label className="text-xs font-mono text-gray-400 block ml-1 uppercase">Email Address</label>
                                        <div className="relative">
                                            <Mail className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500" />
                                            <input
                                                aria-label="email"
                                                type="email"
                                                value={email}
                                                onChange={(e) => setEmail(e.target.value)}
                                                placeholder="artist@indii.music"
                                                autoComplete="email"
                                                className="w-full pl-12 pr-4 py-4 bg-white/5 border border-white/10 rounded-2xl focus:border-green-500/50 focus:ring-2 focus:ring-green-500/50 focus-visible:outline-none transition-all placeholder:text-gray-600"
                                                required
                                            />
                                        </div>
                                    </div>

                                    {termsCheckbox}

                                    {authError && (
                                        <motion.p
                                            role="alert"
                                            data-testid="auth-error"
                                            initial={{ opacity: 0 }}
                                            animate={{ opacity: 1 }}
                                            className="text-red-400 text-xs font-mono text-center p-3 bg-red-500/10 border border-red-500/20 rounded-xl"
                                        >
                                            {authError}
                                        </motion.p>
                                    )}

                                    <button
                                        type="submit"
                                        disabled={authLoading}
                                        className="group relative w-full flex items-center justify-center gap-3 min-h-[44px] px-6 py-4 bg-green-600 text-white rounded-2xl font-bold hover:bg-green-500 transition-all shadow-[0_0_30px_rgba(0,255,102,0.3)] hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
                                    >
                                        {authLoading ? (
                                            <Loader2 className="w-5 h-5 animate-spin" />
                                        ) : (
                                            <>
                                                <Mail className="w-5 h-5" />
                                                <span>Send Reset Link</span>
                                            </>
                                        )}
                                        <div className="absolute inset-0 rounded-2xl bg-linear-to-r from-transparent via-white/10 to-transparent translate-x-[-100%] group-hover:translate-x-[100%] transition-transform duration-700" />
                                    </button>
                                </form>
                            )}
                        </motion.div>
                    ) : (
                        <motion.div
                            key="auth-form"
                            initial={{ opacity: 0, x: -20 }}
                            animate={{ opacity: 1, x: 0 }}
                            exit={{ opacity: 0, x: 20 }}
                            transition={{ duration: 0.2 }}
                        >
                            {/* Sign In / Create Account tab switcher */}
                            <div className="flex bg-white/5 border border-white/10 rounded-2xl p-1 mb-6">
                            <button
                                type="button"
                                onClick={() => { switchView('signin'); setConfirmPassword(''); setDateOfBirth(''); }}
                                className={`flex-1 flex items-center justify-center gap-2 min-h-[44px] py-2.5 rounded-xl text-sm font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black ${!isSignUpMode ? 'bg-green-600 text-white shadow-[0_0_20px_rgba(0,255,102,0.4)]' : 'text-gray-400 hover:text-white'}`}
                            >
                                <LogIn className="w-4 h-4" />
                                Sign In
                            </button>
                            <button
                                type="button"
                                onClick={() => { switchView('signup'); }}
                                data-testid="toggle-auth-mode"
                                className={`flex-1 flex items-center justify-center gap-2 min-h-[44px] py-2.5 rounded-xl text-sm font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black ${isSignUpMode ? 'bg-green-600 text-white shadow-[0_0_20px_rgba(0,255,102,0.4)]' : 'text-gray-400 hover:text-white'}`}
                            >
                                <UserPlus className="w-4 h-4" />
                                Create Account
                                </button>
                            </div>

                            <motion.form
                                onSubmit={handleSubmit}
                                className="space-y-4"
                            >
                                <div className="space-y-2">
                                    <label className="text-xs font-mono text-gray-400 block ml-1 uppercase">Email Address</label>
                                    <div className="relative">
                                        <Mail className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500" />
                                        <input
                                            aria-label="email"
                                            type="email"
                                            value={email}
                                            onChange={(e) => setEmail(e.target.value)}
                                            placeholder="artist@indii.music"
                                            autoComplete="email"
                                            className="w-full pl-12 pr-4 py-4 bg-white/5 border border-white/10 rounded-2xl focus:border-green-500/50 focus:ring-2 focus:ring-green-500/50 focus-visible:outline-none transition-all placeholder:text-gray-600"
                                            required
                                        />
                                    </div>
                                </div>

                                <div className="space-y-2">
                                    <label className="text-sm font-mono text-gray-400 block ml-1 uppercase">Password</label>
                                    <div className="relative">
                                        <Lock className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500" />
                                        <input
                                            aria-label="password"
                                            type="password"
                                            value={password}
                                            onChange={(e) => setPassword(e.target.value)}
                                            placeholder="••••••••"
                                            autoComplete={isSignUpMode ? 'new-password' : 'current-password'}
                                            className="w-full pl-12 pr-4 py-4 bg-white/5 border border-white/10 rounded-2xl focus:border-green-500/50 focus:ring-2 focus:ring-green-500/50 focus-visible:outline-none transition-all placeholder:text-gray-600"
                                            required
                                        />
                                    </div>
                                </div>

                                {/* Confirm Password & Date of Birth — only in Sign Up mode */}
                                <AnimatePresence mode="wait">
                                    {isSignUpMode && (
                                        <motion.div
                                            key="signup-fields"
                                            initial={{ opacity: 0, height: 0 }}
                                            animate={{ opacity: 1, height: 'auto' }}
                                            exit={{ opacity: 0, height: 0 }}
                                            transition={{ duration: 0.2 }}
                                            className="space-y-4 overflow-hidden"
                                        >
                                            {/* Confirm Password */}
                                            <div className="space-y-2">
                                                <label className="text-xs font-mono text-gray-400 block ml-1 uppercase">Confirm Password</label>
                                                <div className="relative">
                                                    <Lock className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500" />
                                                    <input
                                                        aria-label="confirm password"
                                                        type="password"
                                                        value={confirmPassword}
                                                        onChange={(e) => setConfirmPassword(e.target.value)}
                                                        placeholder="••••••••"
                                                        autoComplete="new-password"
                                                        className="w-full pl-12 pr-4 py-4 bg-white/5 border border-white/10 rounded-2xl focus:border-green-500/50 focus:ring-2 focus:ring-green-500/50 focus-visible:outline-none transition-all placeholder:text-gray-600"
                                                        required
                                                    />
                                                </div>
                                            </div>

                                            {/* COPPA Age Gate (Item 305) */}
                                            <div className="space-y-2">
                                                <label className="text-xs font-mono text-gray-400 block ml-1 uppercase">Date of Birth</label>
                                                <div className="relative">
                                                    <Calendar className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500" />
                                                    <input
                                                        aria-label="date of birth"
                                                        type="text"
                                                        inputMode="numeric"
                                                        value={dateOfBirth}
                                                        onChange={(e) => setDateOfBirth(e.target.value)}
                                                        placeholder="MM/DD/YYYY"
                                                        pattern="(\d{1,2}(/|-)\d{1,2}(/|-)\d{4})|(\d{4}-\d{2}-\d{2})"
                                                        title="Use MM/DD/YYYY or YYYY-MM-DD"
                                                        className="w-full pl-12 pr-4 py-4 bg-white/5 border border-white/10 rounded-2xl focus:border-green-500/50 focus:ring-2 focus:ring-green-500/50 focus-visible:outline-none transition-all text-white [color-scheme:dark]"
                                                        required
                                                    />
                                                </div>
                                                <p className="text-xs text-gray-500 ml-1">Use MM/DD/YYYY or YYYY-MM-DD. You must be 13 or older to create an account.</p>
                                            </div>
                                        </motion.div>
                                    )}
                                </AnimatePresence>

                                {termsCheckbox}

                                {authError && (
                                    <motion.p
                                        role="alert"
                                        data-testid="auth-error"
                                        initial={{ opacity: 0 }}
                                        animate={{ opacity: 1 }}
                                        className="text-red-400 text-xs font-mono text-center p-3 bg-red-500/10 border border-red-500/20 rounded-xl"
                                    >
                                        {authError}
                                    </motion.p>
                                )}

                                <div className="flex flex-col gap-3 pt-2">
                                    <button
                                        type="submit"
                                        disabled={authLoading}
                                        className="group relative w-full flex items-center justify-center gap-3 min-h-[44px] px-6 py-4 bg-green-600 text-white rounded-2xl font-bold hover:bg-green-500 transition-all shadow-[0_0_30px_rgba(0,255,102,0.3)] hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
                                    >
                                        {authLoading ? (
                                            <Loader2 className="w-5 h-5 animate-spin" />
                                        ) : isSignUpMode ? (
                                            <>
                                                <UserPlus className="w-5 h-5" />
                                                <span>Create Account</span>
                                            </>
                                        ) : (
                                            <>
                                                <LogIn className="w-5 h-5" />
                                                <span>Sign In</span>
                                            </>
                                        )}
                                        <div className="absolute inset-0 rounded-2xl bg-linear-to-r from-transparent via-white/10 to-transparent translate-x-[-100%] group-hover:translate-x-[100%] transition-transform duration-700" />
                                    </button>
                                </div>

                                {/* Forgot Password link — only on Sign In view */}
                                {!isSignUpMode && (
                                    <div className="text-center pt-1">
                                        <button
                                            type="button"
                                            onClick={() => switchView('forgot-password')}
                                            className="text-sm text-gray-500 hover:text-dept-creative transition-colors font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-400/60 focus-visible:ring-offset-2 focus-visible:ring-offset-black rounded-md px-1"
                                        >
                                            Forgot Password?
                                        </button>
                                    </div>
                                )}

                                {showGuestLogin && (
                                    <>
                                        <div className="relative flex items-center gap-4 my-6">
                                            <div className="h-px flex-1 bg-white/10" />
                                            <span className="text-xs text-gray-500 font-mono">OR</span>
                                            <div className="h-px flex-1 bg-white/10" />
                                        </div>

                                        <button
                                            type="button"
                                            onClick={async () => {
                                                await loginAsGuest();
                                                useStore.getState().setModule('dashboard');
                                            }}
                                            disabled={authLoading}
                                            data-testid="guest-login-btn"
                                            className="group relative w-full flex items-center justify-center gap-3 min-h-[44px] px-6 py-4 bg-linear-to-r from-amber-500/20 to-green-900/30 border border-amber-500/30 text-amber-200 rounded-2xl font-semibold hover:bg-amber-500/20 transition-all hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
                                        >
                                            <User className="w-5 h-5 text-amber-400" />
                                            <span>Explore as Guest</span>
                                        </button>
                                    </>
                                )}
                            </motion.form>
                        </motion.div>
                    )}
                </AnimatePresence>
            </motion.div>

            {/* Footer */}
            <div className="absolute bottom-8 left-0 w-full text-center text-xs text-gray-500 font-mono tracking-widest uppercase pointer-events-none px-4">
                <a href={legalOrigin + '/privacy'} target="_blank" rel="noopener noreferrer" className="hover:text-gray-400 transition-colors pointer-events-auto">Privacy Policy</a> • <a href={legalOrigin + STUDIO_TERMS_PATH} target="_blank" rel="noopener noreferrer" className="hover:text-gray-400 transition-colors pointer-events-auto">Terms of Service</a> • © 2026 New Detroit Music LLC
            </div>
        </div>
    );
}
