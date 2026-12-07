import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    arcjet: vi.fn(),
    anonymousProtect: vi.fn(),
    freeProtect: vi.fn(),
    paidProtect: vi.fn(),
    founderProtect: vi.fn(),
    adminProtect: vi.fn(),
    byoProtect: vi.fn(),
    shield: vi.fn(),
    slidingWindow: vi.fn(),
    withRule: vi.fn(),
    loggerError: vi.fn(),
    loggerWarn: vi.fn(),
    loggerDebug: vi.fn(),
    enforceRateLimit: vi.fn(),
}));

vi.mock("@arcjet/node", () => ({
    default: mocks.arcjet,
    shield: mocks.shield,
    slidingWindow: mocks.slidingWindow,
}));

vi.mock("firebase-functions/logger", () => ({
    error: mocks.loggerError,
    warn: mocks.loggerWarn,
    debug: mocks.loggerDebug,
}));

vi.mock("../../lib/rateLimit", () => ({
    enforceRateLimit: mocks.enforceRateLimit,
}));

type DecisionOptions = {
    denied?: boolean;
    errored?: boolean;
    errorMessage?: string;
    rateLimit?: boolean;
    reset?: number;
};

const request = {
    method: "GET",
    url: "/api/health",
    headers: {
        host: "localhost",
    },
    socket: {
        encrypted: true,
    },
};

function mockDecision(options: DecisionOptions = {}) {
    return {
        id: "decision_test",
        isDenied: () => Boolean(options.denied),
        isErrored: () => Boolean(options.errored),
        reason: options.errored
            ? { message: options.errorMessage ?? "Arcjet service error" }
            : {
                type: options.rateLimit ? "RATE_LIMIT" : "SHIELD",
                isRateLimit: () => Boolean(options.rateLimit),
                reset: options.reset ?? 17,
            },
    };
}

async function loadArcjetModule() {
    return import("./arcjet");
}

describe("Arcjet request protection", () => {
    beforeEach(() => {
        vi.resetModules();
        vi.clearAllMocks();

        vi.stubEnv("ARCJET_KEY", "ajkey_test_key");
        vi.stubEnv("K_SERVICE", undefined);
        vi.stubEnv("NODE_ENV", undefined);

        mocks.shield.mockReturnValue({ kind: "shield" });
        mocks.slidingWindow.mockImplementation((options) => ({
            kind: "slidingWindow",
            options,
        }));

        const protectors = [
            mocks.anonymousProtect,
            mocks.freeProtect,
            mocks.paidProtect,
            mocks.founderProtect,
            mocks.adminProtect,
            mocks.byoProtect,
        ];
        let clientIndex = 0;
        mocks.withRule.mockImplementation(() => {
            const protect = protectors[clientIndex++]!;
            return { protect };
        });

        mocks.arcjet.mockReturnValue({ withRule: mocks.withRule });
        protectors.forEach(protect => protect.mockResolvedValue(mockDecision()));
    });

    it("creates a shared Arcjet client with shield and route-specific sliding windows", async () => {
        await loadArcjetModule();

        expect(mocks.arcjet).toHaveBeenCalledWith({
            key: "ajkey_test_key",
            rules: [{ kind: "shield" }],
        });
        expect(mocks.shield).toHaveBeenCalledWith({ mode: "LIVE" });
        expect(mocks.slidingWindow).toHaveBeenNthCalledWith(1, {
            mode: "LIVE",
            interval: "1m",
            max: 10,
        });
        expect(mocks.slidingWindow).toHaveBeenNthCalledWith(2, {
            mode: "LIVE",
            characteristics: ["userId"],
            interval: "1m",
            max: 20,
        });
        expect(mocks.slidingWindow).toHaveBeenNthCalledWith(3, expect.objectContaining({ max: 60 }));
        expect(mocks.slidingWindow).toHaveBeenNthCalledWith(4, expect.objectContaining({ max: 120 }));
        expect(mocks.slidingWindow).toHaveBeenNthCalledWith(5, expect.objectContaining({ max: 120 }));
        expect(mocks.slidingWindow).toHaveBeenNthCalledWith(6, expect.objectContaining({ max: 45 }));
    });

    it("scopes WAF body shield away when skipBodyShield is true while still enforcing per-user sliding-window rate limits (ISSUE-1711)", async () => {
        const rateLimitOnlyProtect = vi.fn().mockResolvedValue(mockDecision({ denied: false }));
        const rateLimitOnlyWithRule = vi.fn().mockReturnValue({ protect: rateLimitOnlyProtect });
        mocks.arcjet
            .mockReturnValueOnce({ withRule: mocks.withRule })
            .mockReturnValueOnce({ withRule: rateLimitOnlyWithRule });

        const { protectAuthenticatedApiRequest } = await loadArcjetModule();
        const result = await protectAuthenticatedApiRequest(request as never, {
            userId: "admin_owner",
            policy: "admin",
            operationId: "generate-content-stream:1",
            skipBodyShield: true,
        });

        expect(result).toEqual({ allowed: true });
        expect(mocks.arcjet).toHaveBeenNthCalledWith(2, {
            key: "ajkey_test_key",
            rules: [],
        });
        expect(rateLimitOnlyWithRule).toHaveBeenCalledWith(expect.objectContaining({
            kind: "slidingWindow",
            options: expect.objectContaining({ max: 120, characteristics: ["userId"] }),
        }));
        expect(rateLimitOnlyProtect).toHaveBeenCalledWith(request, {
            userId: "admin_owner",
            correlationId: "generate-content-stream:1",
        });

        // Verify rate-limit denials are still enforced when skipBodyShield is true.
        rateLimitOnlyProtect.mockResolvedValueOnce(mockDecision({ denied: true, rateLimit: true, reset: 14 }));
        const rateLimited = await protectAuthenticatedApiRequest(request as never, {
            userId: "admin_owner",
            policy: "admin",
            operationId: "generate-content-stream:2",
            skipBodyShield: true,
        });
        expect(rateLimited).toEqual({
            allowed: false,
            status: 429,
            code: "RATE_LIMITED",
            message: "Too many requests. Please slow down.",
            retryAfterSeconds: 14,
        });
    });

    it("allows a low-risk anonymous read when Arcjet allows it", async () => {
        const { protectAnonymousSignupRequest } = await loadArcjetModule();

        expect(mocks.arcjet).toHaveBeenCalledTimes(1);
        const result = await protectAnonymousSignupRequest(request as never, "operation-1", "allow-low-risk-read");
        expect(mocks.anonymousProtect).toHaveBeenCalledWith(request, { correlationId: "operation-1" });
        expect(result).toEqual({ allowed: true });
    });

    it("returns 429 when the authenticated per-user rate limit denies the request", async () => {
        mocks.freeProtect.mockResolvedValue(mockDecision({ denied: true, rateLimit: true, reset: 22 }));
        const { protectAuthenticatedApiRequest } = await loadArcjetModule();

        await expect(protectAuthenticatedApiRequest(request as never, {
            userId: "user_123",
            policy: "verified-free",
            operationId: "operation-1",
        })).resolves.toEqual({
            allowed: false,
            status: 429,
            code: "RATE_LIMITED",
            message: "Too many requests. Please slow down.",
            retryAfterSeconds: 22,
        });
        expect(mocks.freeProtect).toHaveBeenCalledWith(request, { userId: "user_123", correlationId: "operation-1" });
    });

    it("returns 403 for a non-rate-limit denial and logs which rule denied it (ISSUE-1711)", async () => {
        mocks.freeProtect.mockResolvedValue(mockDecision({ denied: true }));
        const { protectAuthenticatedApiRequest } = await loadArcjetModule();

        await expect(protectAuthenticatedApiRequest(request as never, {
            userId: "user_123",
            policy: "verified-free",
            operationId: "operation-1",
        })).resolves.toEqual({
            allowed: false,
            status: 403,
            code: "REQUEST_BLOCKED",
            message: "Request blocked by security policy.",
        });
        expect(mocks.loggerWarn).toHaveBeenCalledWith("[Arcjet] Request blocked", expect.objectContaining({
            policy: "verified-free",
            operationId: "operation-1",
            reasonType: "SHIELD",
        }));
    });

    it("fails closed on a transient Arcjet service error for an authenticated operation", async () => {
        mocks.freeProtect.mockRejectedValue(new Error("network unavailable"));
        const { protectAuthenticatedApiRequest } = await loadArcjetModule();

        await expect(protectAuthenticatedApiRequest(request as never, {
            userId: "user_123",
            policy: "verified-free",
            operationId: "operation-1",
        })).resolves.toMatchObject({ allowed: false, status: 503, code: "SECURITY_UNAVAILABLE", retryAfterSeconds: 60 });
        expect(mocks.loggerWarn).toHaveBeenCalledWith("[Arcjet] Request protection unavailable", expect.objectContaining({
            policy: "verified-free",
            operationId: "operation-1",
            reason: "decision_error",
        }));
    });

    it("retries once on a transient timeout and allows the request when the retry succeeds (ISSUE-1360)", async () => {
        mocks.freeProtect
            .mockRejectedValueOnce(new Error("[deadline_exceeded] the operation timed out"))
            .mockResolvedValueOnce(mockDecision({ denied: false }));
        const { protectAuthenticatedApiRequest } = await loadArcjetModule();

        const result = await protectAuthenticatedApiRequest(request as never, {
            userId: "user_123",
            policy: "verified-free",
            operationId: "operation-1",
        });

        expect(result).toEqual({ allowed: true });
        expect(mocks.freeProtect).toHaveBeenCalledTimes(2);
        expect(mocks.freeProtect).toHaveBeenLastCalledWith(request, { userId: "user_123", correlationId: "operation-1" });
    });

    it("retries an errored timeout decision and allows the request when the retry succeeds", async () => {
        mocks.freeProtect
            .mockResolvedValueOnce(mockDecision({
                errored: true,
                errorMessage: "[deadline_exceeded] the operation timed out",
            }))
            .mockResolvedValue(mockDecision({ denied: false }));
        const { protectAuthenticatedApiRequest } = await loadArcjetModule();

        const result = await protectAuthenticatedApiRequest(request as never, {
            userId: "user_123",
            policy: "verified-free",
            operationId: "operation-1",
        });

        expect(result).toEqual({ allowed: true });
        expect(mocks.freeProtect).toHaveBeenCalledTimes(2);
    });

    it("does not retry non-transient errors (bad key, malformed request)", async () => {
        mocks.freeProtect.mockRejectedValue(new Error("invalid api key"));
        const { protectAuthenticatedApiRequest } = await loadArcjetModule();

        await expect(protectAuthenticatedApiRequest(request as never, {
            userId: "user_123",
            policy: "verified-free",
            operationId: "operation-1",
        })).resolves.toMatchObject({ allowed: false, status: 503, code: "SECURITY_UNAVAILABLE" });
        expect(mocks.freeProtect).toHaveBeenCalledTimes(1);
    });

    it("fails closed when ARCJET_KEY is missing, regardless of runtime mode", async () => {
        vi.stubEnv("ARCJET_KEY", undefined);

        const { protectAuthenticatedApiRequest } = await loadArcjetModule();

        await expect(protectAuthenticatedApiRequest(request as never, {
            userId: "user_123",
            policy: "verified-free",
            operationId: "operation-1",
        })).resolves.toEqual({
            allowed: false,
            status: 503,
            code: "SECURITY_UNAVAILABLE",
            message: "Request protection is temporarily unavailable.",
            retryAfterSeconds: 60,
        });
        expect(mocks.freeProtect).not.toHaveBeenCalled();
        expect(mocks.loggerError).toHaveBeenCalledWith(
            "[Arcjet] Request protection unavailable",
            expect.objectContaining({ policy: "verified-free", reason: "missing_configuration" }),
        );
    });

    it("allows only the documented low-risk read to degrade when the secret is missing", async () => {
        vi.stubEnv("ARCJET_KEY", undefined);
        const { protectAnonymousSignupRequest } = await loadArcjetModule();

        await expect(protectAnonymousSignupRequest(request as never, "health-1", "allow-low-risk-read"))
            .resolves.toEqual({ allowed: true, degraded: true });
    });

    it("derives policy classes only from backend entitlement and administrative state", async () => {
        const { policyClassForServerEntitlement } = await loadArcjetModule();
        const { SubscriptionTier } = await import("../../shared/subscription/types");

        expect(policyClassForServerEntitlement({ tier: SubscriptionTier.FREE, isAdmin: false })).toBe("verified-free");
        expect(policyClassForServerEntitlement({ tier: SubscriptionTier.START, isAdmin: false })).toBe("paid");
        expect(policyClassForServerEntitlement({ tier: SubscriptionTier.BUILD, isAdmin: false })).toBe("paid");
        expect(policyClassForServerEntitlement({ tier: SubscriptionTier.SCALE, isAdmin: false })).toBe("paid");
        expect(policyClassForServerEntitlement({ tier: SubscriptionTier.PRO_MONTHLY, isAdmin: false })).toBe("paid");
        expect(policyClassForServerEntitlement({ tier: SubscriptionTier.FOUNDER, isAdmin: false })).toBe("founder");
        expect(policyClassForServerEntitlement({ tier: SubscriptionTier.FREE, isAdmin: true })).toBe("admin");
        expect(policyClassForServerEntitlement({ tier: SubscriptionTier.FREE, isAdmin: false, bringYourOwnApiEnabled: true })).toBe("byo-api");
    });

    it("falls back to distributed rate limiting for authenticated callers when Arcjet monthly quota is exhausted", async () => {
        mocks.enforceRateLimit.mockResolvedValue(undefined);
        mocks.freeProtect.mockResolvedValue(mockDecision({
            errored: true,
            errorMessage: "[resource_exhausted] quota exceeded: log_drains (0/0 bytes), protected_requests (28365/10000 requests), total_requests (28365/10000 requests)",
        }));
        const { protectAuthenticatedApiRequest } = await loadArcjetModule();

        await expect(protectAuthenticatedApiRequest(request as never, {
            userId: "user_123",
            policy: "verified-free",
            operationId: "typesafe-judge:user_123",
        })).resolves.toEqual({ allowed: true, degraded: true });

        expect(mocks.enforceRateLimit).toHaveBeenCalledWith("user_123", "provider-quota-continuity", {
            maxRequests: 30,
            windowMs: 60_000,
        });

        // Subsequent calls during the 5-minute cooldown use the fallback directly without hitting Arcjet again.
        await expect(protectAuthenticatedApiRequest(request as never, {
            userId: "user_123",
            policy: "verified-free",
            operationId: "subscription-check:user_123",
        })).resolves.toEqual({ allowed: true, degraded: true });

        expect(mocks.freeProtect).toHaveBeenCalledTimes(1);
    });

    it("enforces 429 rate limit if fallback quota continuity budget is exceeded", async () => {
        mocks.enforceRateLimit.mockRejectedValue(Object.assign(new Error("Rate limit exceeded"), { code: "resource-exhausted" }));
        mocks.freeProtect.mockResolvedValue(mockDecision({
            errored: true,
            errorMessage: "[resource_exhausted] quota exceeded: protected_requests (28365/10000 requests)",
        }));
        const { protectAuthenticatedApiRequest } = await loadArcjetModule();

        await expect(protectAuthenticatedApiRequest(request as never, {
            userId: "user_123",
            policy: "verified-free",
            operationId: "typesafe-judge:user_123",
        })).resolves.toMatchObject({ allowed: false, status: 429, code: "RATE_LIMITED" });
    });

    it("enforces Firestore rate limiting without calling Arcjet when mode is local-rate-limit", async () => {
        mocks.enforceRateLimit.mockResolvedValue(undefined);
        const { protectAuthenticatedApiRequest } = await loadArcjetModule();

        const result = await protectAuthenticatedApiRequest(request as never, {
            userId: "user_local",
            policy: "verified-free",
            operationId: "relay:heartbeat",
            mode: "local-rate-limit",
            rateLimit: { bucket: "studio-relay-session", maxRequests: 60, windowMs: 60_000 },
        });

        expect(result).toEqual({ allowed: true });
        expect(mocks.freeProtect).not.toHaveBeenCalled();
        expect(mocks.enforceRateLimit).toHaveBeenCalledWith("user_local", "studio-relay-session", {
            maxRequests: 60,
            windowMs: 60_000,
        });
    });

    it("returns 429 when local-rate-limit Firestore limiter throws resource-exhausted", async () => {
        mocks.enforceRateLimit.mockRejectedValue(Object.assign(new Error("Rate limit exceeded"), { code: "resource-exhausted" }));
        const { protectAuthenticatedApiRequest } = await loadArcjetModule();

        const result = await protectAuthenticatedApiRequest(request as never, {
            userId: "user_local",
            policy: "verified-free",
            operationId: "relay:lease",
            mode: "local-rate-limit",
            rateLimit: { bucket: "studio-relay-lease", maxRequests: 20, windowMs: 60_000 },
        });

        expect(result).toEqual({
            allowed: false,
            status: 429,
            code: "RATE_LIMITED",
            message: "Too many requests. Please slow down.",
            retryAfterSeconds: 60,
        });
        expect(mocks.freeProtect).not.toHaveBeenCalled();
    });

    it("fails closed with 503 when local-rate-limit Firestore limiter errors", async () => {
        mocks.enforceRateLimit.mockRejectedValue(new Error("firestore offline"));
        const { protectAuthenticatedApiRequest } = await loadArcjetModule();

        const result = await protectAuthenticatedApiRequest(request as never, {
            userId: "user_local",
            policy: "verified-free",
            operationId: "read:sub",
            mode: "local-rate-limit",
        });

        expect(result).toMatchObject({ allowed: false, status: 503, code: "SECURITY_UNAVAILABLE" });
        expect(mocks.freeProtect).not.toHaveBeenCalled();
    });

    it("degrades allow-low-risk-read anonymous local-rate-limit checks without calling Arcjet", async () => {
        mocks.enforceRateLimit.mockRejectedValue(new Error("firestore offline"));
        const { protectAnonymousSignupRequest } = await loadArcjetModule();

        const result = await protectAnonymousSignupRequest(
            { ...request, ip: "203.0.113.5" } as never,
            "health-check",
            "allow-low-risk-read",
            { mode: "local-rate-limit", rateLimit: { bucket: "health-check", maxRequests: 120, windowMs: 60_000 } },
        );

        expect(result).toEqual({ allowed: true, degraded: true });
        expect(mocks.anonymousProtect).not.toHaveBeenCalled();
        expect(mocks.enforceRateLimit).toHaveBeenCalledWith("anon:203.0.113.5", "health-check", {
            maxRequests: 120,
            windowMs: 60_000,
        });
    });

    it("falls back to Firestore quota continuity when client.protect throws provider quota error", async () => {
        mocks.freeProtect.mockRejectedValue(
            new Error("[resource_exhausted] quota exceeded: protected_requests (28365/10000 requests)"),
        );
        mocks.enforceRateLimit.mockResolvedValue(undefined);
        const { protectAuthenticatedApiRequest } = await loadArcjetModule();

        const result = await protectAuthenticatedApiRequest(request as never, {
            userId: "user_123",
            policy: "verified-free",
            operationId: "operation-1",
        });

        expect(result).toEqual({ allowed: true, degraded: true });
        expect(mocks.freeProtect).toHaveBeenCalledTimes(1);
    });
});
