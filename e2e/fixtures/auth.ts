import { aiStreamBody } from './aiStream';
import boardroomJudgments from './boardroomJudgments.json' with { type: 'json' };

type RecordedJudgment = { choice: string; confidence: number };
type RecordedQuestion = 'intent' | 'complexity' | 'specialist' | 'corpus';
/** Live Jev answer recorded by scripts/record-boardroom-judgments.mjs for this exact prompt. */
function recordedBoardroomJudgment(query: unknown, question: RecordedQuestion): RecordedJudgment | null {
  if (typeof query !== 'string') return null;
  const judgments = boardroomJudgments.judgments as Record<string, Partial<Record<RecordedQuestion, RecordedJudgment>>>;
  return judgments[query.trim()]?.[question] ?? null;
}
import { test as base, Page, Route, Request } from "@playwright/test";

/**
 * Auth fixture — bypasses Firebase auth for E2E tests using state injection.
 */

/** Typed shape of E2E-injected window globals to avoid `any` */
interface E2EWindowGlobals {
  electronAPI: {
    getPlatform: () => Promise<string>;
    getAppVersion: () => Promise<string>;
    showNotification: () => void;
    selectFile: () => Promise<string>;
    audio: { analyze: () => Promise<unknown> };
    credentials: {
      save: () => Promise<void>;
      get: () => Promise<Record<string, unknown>>;
      delete: () => Promise<boolean>;
    };
    sftp: {
      connect: () => Promise<{ success: boolean }>;
      disconnect: () => Promise<void>;
      isConnected: () => Promise<boolean>;
      uploadDirectory: () => Promise<{ success: boolean }>;
    };
    distribution: {
      validateMetadata: () => Promise<unknown>;
      generateISRC: () => Promise<unknown>;
      generateUPC: () => Promise<unknown>;
      generateDDEX: () => Promise<unknown>;
      submitRelease: () => Promise<unknown>;
      onSubmitProgress: (
        cb: (data: { step: string; progress: number }) => void,
      ) => () => void;
    };
  };
  FIREBASE_E2E_MOCK: boolean;
  FIREBASE_USER_MOCK: {
    uid: string;
    email: string;
    displayName: string;
    isAnonymous: boolean;
    getIdToken: () => Promise<string>;
  };
}

export type AuthFixtures = {
  authedPage: Page;
};

/**
 * Applies the full E2E mock harness (CORS patching, Firestore/Auth/Vertex/RAG route
 * interception, injected electronAPI + FIREBASE_E2E_MOCK globals, localStorage bypass
 * flags, and the login-form-or-dashboard wait) to an arbitrary Playwright `Page`.
 *
 * This is the same setup the `authedPage` fixture below applies to its single page —
 * extracted so multi-context specs (e.g. simulating two independent devices sharing
 * one browser process) can apply identical mocking to each context's page individually.
 * Playwright fixtures only ever hand you one `page`; tests that need N independent
 * browser contexts must call this directly on each context's page.
 */
export async function setupE2EPage(page: Page): Promise<void> {
    // Dynamically patch all page.route handlers to return correct CORS headers matching request origin
    const originalRoute = page.route.bind(page);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (page as any).route = (url: string | RegExp | ((url: URL) => boolean), handler: (route: Route, request: Request) => void, options?: { times?: number }) => {
      return originalRoute(url, async (route: Route) => {
        const req = route.request();
        const originalFulfill = route.fulfill.bind(route);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        route.fulfill = async (fulfillOptions: any) => {
          const reqHeaders = req.headers();
          const reqOrigin = reqHeaders['origin'] || reqHeaders['Origin'] || 'https://indii-music-studio.web.app';
          const patchedHeaders = {
            ...fulfillOptions.headers,
            "Access-Control-Allow-Origin": reqOrigin,
            "Access-Control-Allow-Credentials": "true",
          };
          return originalFulfill({
            ...fulfillOptions,
            headers: patchedHeaders
          });
        };
        return handler(route);
      }, options);
    };

    // Log browser console messages to terminal for CI debugging
    page.on("console", (msg) => {
      const type = msg.type();
      const text = msg.text();
      if (
        type === "error" ||
        text.includes("[E2E]") ||
        text.includes("[DEBUG]") ||
        text.includes("[DISTRO TEST]")
      ) {
        console.log(`[BROWSER ${type.toUpperCase()}] ${text}`);
      }
    });

    // Track failed/rejected requests to pinpoint 4xx/500 errors
    page.on("response", (response) => {
      const url = response.url();
      if (response.status() >= 400) {
        // Ignore intentional 403s on Firestore WebChannel streams
        if (response.status() === 403 && url.includes('firestore.googleapis.com')) {
          return;
        }
        console.log(
          `[BROWSER NETWORK ERROR] ${response.status()} on ${url}`,
        );
      }
    });
    page.on("requestfailed", (request) => {
      const url = request.url();
      // Ignore intentional failures on Firestore WebChannel streams
      if (url.includes('firestore.googleapis.com') && url.includes('channel')) {
        return;
      }
      console.log(
        `[BROWSER NETWORK FAILED] ${request.failure()?.errorText} on ${url}`,
      );
    });

    const rawUrl = process.env.PLAYWRIGHT_BASE_URL || "http://localhost:4242";
    const origin = rawUrl.endsWith('/') ? rawUrl.slice(0, -1) : rawUrl;
    const corsHeaders = {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, x-client-version, X-HTTP-Session-Id, X-Goog-Api-Key, X-Goog-Api-Client, X-Firebase-Client",
    };

    // 🛡️ SAFETY CATCH-ALL: Block any remaining googleapis.com AND cloudfunctions.net traffic not caught below.
    // Playwright evaluates routes in reverse registration order.
    // By registering these FIRST, they have the LOWEST precedence, acting as a true catch-all fallback.
    await page.route("**/*.googleapis.com/**", async (route) => {
      const url = route.request().url();
      console.log(
        `[E2E] CATCH-ALL intercepted (googleapis): ${route.request().method()} ${url}`,
      );

      if (route.request().method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: corsHeaders });
        return;
      }

      await route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: "application/json",
        body: JSON.stringify({}),
      });
    });

    // Mock Firestore Authentication Headers for E2E
    // The Firestore emulator accepts unverified JWTs as authorization headers.
    await page.route("http://127.0.0.1:8080/**", async (route) => {
      const headers = { ...route.request().headers() };
      const url = route.request().url();

      if (url.includes("google.firestore.v1.Firestore") || url.includes("/documents/")) {
        await route.fulfill({
          status: 403,
          headers: {
            "Access-Control-Allow-Origin": origin,
            "Access-Control-Allow-Credentials": "true",
          },
          contentType: "application/json",
          body: "{}",
        });
        return;
      }
      
      // If we aren't already passing an Authorization header...
      if (!headers['authorization']) {
          // Unverified JWT format for emulator: header.payload.signature
          // Payload must match FIREBASE_USER_MOCK (sub: "test-user-uid-e2e")
          const jwtHeader = Buffer.from(JSON.stringify({ alg: "none", type: "JWT" })).toString('base64url');
          const jwtPayload = Buffer.from(JSON.stringify({ 
              sub: "test-user-uid-e2e",
              iss: "https://securetoken.google.com/indii-music-founder",
              aud: "indii-music-founder",
              auth_time: Math.floor(Date.now() / 1000),
              user_id: "test-user-uid-e2e",
              iat: Math.floor(Date.now() / 1000),
              exp: Math.floor(Date.now() / 1000) + 3600,
              email: "wiil@indii.music",
              email_verified: true,
              firebase: {
                  sign_in_provider: "custom",
                  identities: {}
              }
          })).toString('base64url');
          const fakeJwt = `${jwtHeader}.${jwtPayload}.unsigned`;
          
          headers['authorization'] = `Bearer ${fakeJwt}`;
      }
      
      await route.continue({ headers });
    });

    const handleCloudFunction = async (route: Route) => {
      const url = route.request().url();
      console.log(
        `[E2E] CATCH-ALL intercepted (cloudfunctions): ${route.request().method()} ${url}`,
      );

      if (route.request().method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: corsHeaders });
        return;
      }

      if (url.includes("ragProxy") || url.includes("files?uploadType")) {
        await route.fulfill({
          status: 200,
          headers: corsHeaders,
          contentType: "application/json",
          body: JSON.stringify({
            file: { name: "files/mock-file-123", state: "ACTIVE" },
          }),
        });
        return;
      }

      if (url.includes("generateContentStream")) {
        let userMessage = "";
        let contents: any[] = [];
        try {
          const parsed = JSON.parse(route.request().postData() || "{}");
          contents = Array.isArray(parsed.contents) ? parsed.contents : [];
          console.log("[E2E mock DEBUG CONTENTS] ->", JSON.stringify(contents));
          const userContents = contents.filter((c: any) => c?.role === "user");
          const userTextContents = userContents.filter((c: any) =>
            c?.parts?.some((p: any) => p?.text && p.text.trim() && !p.text.trim().startsWith("Continue."))
          );
          const lastUser = userTextContents.length > 0
            ? userTextContents[userTextContents.length - 1]
            : userContents[userContents.length - 1];
          userMessage = lastUser?.parts?.map((p: any) => p?.text || "").join(" ") || "";
        } catch (error) {
          console.log(`[E2E] Failed to parse generateContentStream payload: ${(error as Error).message}`);
        }

        const lower = userMessage.toLowerCase();
        console.log("[E2E mock] contents array:", JSON.stringify(contents));
        let text = "*(Analysis complete)*";
        const functionCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
        const pushSeat = (agentId: string) => functionCalls.push({ name: "seat_agent", args: { targetAgentId: agentId } });
        const pushUnseat = (agentId: string) => functionCalls.push({ name: "unseat_agent", args: { targetAgentId: agentId } });

        if (contents.some((c: any) => c?.role === 'function' || (c?.parts && c.parts.some((p: any) => p?.functionResponse)))) {
          console.log("[E2E mock] Detected function response!");
          text = "[Publicist]: Here is your pitch: MOCK_DATA_FROM_MCP_SERVER.";
        } else if (lower.includes("generate a playlist pitch")) {
          text = "[Publicist]: Generating the pitch...";
          functionCalls.push({ name: "generate_playlist_pitch", args: { releaseId: "track-123", targetPlaylist: "RapCaviar" } });
        } else if (lower.includes("bring in marketing and finance")) {
          text = "[Executor]: Hello! I will seat Marketing and Finance at the table immediately to begin our campaign strategy session.";
          pushSeat("marketing");
          pushSeat("finance");
        } else if (lower.includes("how much should we spend") || lower.includes("spend on this campaign")) {
          text = "[Marketing Dept.]: We propose a $5,000 budget targeting TikTok ads and playlist pitching to support the upcoming release. [Finance Dept.]: A $5,000 marketing expense fits within our seasonal cash flow limits. However, we should secure contract splits first.";
        } else if (lower.includes("bring in legal") || lower.includes("check the agreements")) {
          text = "[Executor]: Bringing Legal into the discussion to review the campaign split sheet agreements.";
          pushSeat("legal");
        } else if (lower.includes("good to go") || lower.includes("excused") || lower.includes("thank you")) {
          text = "[Executor]: Marketing and Finance, thank you for the budget details. You are excused.";
          pushUnseat("marketing");
          pushUnseat("finance");
        } else if (lower.includes("split sheet") || lower.includes("templates are we using")) {
          text = "[Executor]: Directing the templates inquiry to our Legal department.";
        } else if (lower.includes("marketing visual") || lower.includes("creative and video") || lower.includes("visual for this campaign")) {
          text = "[Executor]: Summoning Creative Director and Video Agent to design marketing visuals.";
          pushSeat("creative");
          pushSeat("video");
        } else if (lower.includes("social copy") || lower.includes("press release")) {
          text = "[Executor]: Summoning Social and Publicist agents to outline copy and press releases.";
          pushSeat("social");
          pushSeat("publicist");
        } else if (lower.includes("artistic vibe") || lower.includes("brand and music") || lower.includes("align on")) {
          text = "[Executor]: Summoning Brand and Music Directors to align on the artistic vibe.";
          pushSeat("brand");
          pushSeat("music");
        } else if (lower.includes("clear the table") || lower.includes("done for today")) {
          text = "[Executor]: Excusing all remaining agents.";
          ["legal", "creative", "video", "social", "publicist", "brand", "music"].forEach(pushUnseat);
        }

        const streamBody = aiStreamBody({ text, functionCalls });
        console.log(`[DEBUG] [E2E mock] userMessage: "${userMessage}", functionCalls:`, JSON.stringify(functionCalls));
        await route.fulfill({
          status: 200,
          headers: corsHeaders,
          contentType: "text/event-stream",
          body: streamBody,
        });
        return;
      }

      if (url.includes("getSubscription")) {
        await route.fulfill({
          status: 200,
          headers: corsHeaders,
          contentType: "application/json",
          body: JSON.stringify({
            data: {
              id: 'mock-sub-global',
              userId: 'test-user-uid-e2e',
              tier: 'pro_monthly',
              status: 'active',
              currentPeriodStart: Date.now(),
              currentPeriodEnd: Date.now() + 30 * 86400000,
              cancelAtPeriodEnd: false,
              createdAt: Date.now(),
              updatedAt: Date.now()
            },
          }),
        });
        return;
      }

      if (url.includes("getUsageStats")) {
        await route.fulfill({
          status: 200,
          headers: corsHeaders,
          contentType: "application/json",
          body: JSON.stringify({
            data: {
              tier: 'pro_monthly',
              resetDate: Date.now() + 30 * 86400000,
              imagesGenerated: 0,
              imagesRemaining: 100,
              imagesPerMonth: 100,
              videoDurationSeconds: 0,
              videoDurationMinutes: 0,
              videoRemainingMinutes: 10,
              videoTotalMinutes: 10,
              aiChatTokensUsed: 0,
              aiChatTokensRemaining: 100000,
              aiChatTokensPerMonth: 100000,
              storageUsedGB: 0,
              storageRemainingGB: 10,
              storageTotalGB: 10,
              projectsCreated: 0,
              projectsRemaining: 10,
              maxProjects: 10,
              teamMembersUsed: 1,
              teamMembersRemaining: 4,
              maxTeamMembers: 5
            },
          }),
        });
        return;
      }

      // Boardroom dispatch is admitted server-side before any agent streams.
      // Mirror the contract CostControlService.getBoardroomDispatchPlan
      // validates: every requested agent executes, none are deferred.
      if (url.includes("planBoardroomAgentStreamDispatch")) {
        let agentIds: string[] = [];
        try {
          const parsed = JSON.parse(route.request().postData() || "{}");
          const requested = parsed?.data?.agentIds ?? parsed?.agentIds;
          agentIds = Array.isArray(requested) ? requested.filter((id: unknown): id is string => typeof id === "string") : [];
        } catch {
          // fall through with an empty plan
        }
        await route.fulfill({
          status: 200,
          headers: corsHeaders,
          contentType: "application/json",
          body: JSON.stringify({
            data: {
              type: "BOARDROOM_DISPATCH_PLAN",
              code: "BOARDROOM_DISPATCH_READY",
              executedAgentIds: agentIds,
              deferredAgentIds: [],
              // Mirror the server contract (BOARDROOM_MAX_ITERATIONS_PER_AGENT = 2 in
              // packages/firebase/src/functions/billing/enforceOperationCost.ts).
              maxIterationsPerAgent: 2,
              nextContinuationAgentId: null,
              leaseId: "e2e00000-0000-4000-8000-000000000001",
              leaseExpiresAtMs: Date.now() + 5 * 60_000,
              sideEffectOwnerAgentId: agentIds[0] ?? null,
            },
          }),
        });
        return;
      }

      if (url.includes("typesafeJudge")) {
        let postData: any = {};
        try {
          postData = JSON.parse(route.request().postData() || "{}");
        } catch {
          // ignore
        }
        const questions = (postData?.data?.questions || postData?.questions || {}) as Record<string, unknown>;
        const state = (postData?.data?.state || postData?.state || {}) as { query?: unknown };
        const answers: Record<string, unknown> = {};
        for (const [key] of Object.entries(questions)) {
          // Boardroom spec prompts are answered the way the real judge answered them
          // (recorded from live TypeSafe by scripts/record-boardroom-judgments.mjs),
          // including low-confidence answers the app must fall back from. Unknown
          // prompts keep the defaults: `discussion` keeps the Boardroom read-only.
          const recorded = key === 'intent' || key === 'complexity' || key === 'specialist' || key === 'corpus'
            ? recordedBoardroomJudgment(state.query, key)
            : null;
          if (recorded) {
            answers[key] = { type: 'choice', choice: recorded.choice, confidence: recorded.confidence };
          } else if (key === 'intent') {
            answers[key] = { type: 'choice', choice: 'discussion', confidence: 0.95 };
          } else if (key === 'complexity') {
            answers[key] = { choice: 'simple', confidence: 0.95 };
          } else {
            answers[key] = { choice: 'allow', confidence: 0.95 };
          }
        }
        await route.fulfill({
          status: 200,
          headers: corsHeaders,
          contentType: "application/json",
          body: JSON.stringify({ data: { answers } }),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: "application/json",
        body: JSON.stringify({ data: {} }),
      });
    };

    await page.route("**/*.cloudfunctions.net/**", handleCloudFunction);
    await page.route("**/127.0.0.1:5001/**", handleCloudFunction);
    await page.route("**/localhost:5001/**", handleCloudFunction);

    // Intercept ALL Firestore traffic to prevent offline hangs.
    // This covers addDoc/updateDoc writes that block the submission pipeline.
    await page.route("**/firestore.googleapis.com/**", async (route) => {
      const url = route.request().url();
      const method = route.request().method();

      if (method === "OPTIONS") {
        await route.fulfill({ status: 204, headers: corsHeaders });
        return;
      }

      if (
        url.includes(":listen") ||
        url.includes("/Listen/") ||
        url.includes("/Write/") ||
        url.includes("channel?")
      ) {
        await route.fulfill({ status: 403, headers: corsHeaders, body: "{}" });
        return;
      }

      // Handle batchGet for user profile
      if (url.includes("batchGet") || url.includes("documents:get")) {
          await route.fulfill({
            status: 200,
            headers: corsHeaders,
            contentType: "application/json",
            body: JSON.stringify([
              {
                found: {
                  name: "projects/mock-project/databases/(default)/documents/users/test-user-uid-e2e",
                  fields: {
                    uid: { stringValue: "test-user-uid-e2e" },
                    email: { stringValue: "wiil@indii.music" },
                    displayName: { stringValue: "E2E Test User" },
                    onboardingCompleted: { booleanValue: true },
                  },
                  createTime: "2024-01-01T00:00:00.000Z",
                  updateTime: "2024-01-01T00:00:00.000Z",
                },
                readTime: "2024-01-01T00:00:00.000Z"
              }
            ]),
          });
          return;
      }

      // Mock User Profile reads
      if (url.includes("/users/test-user-uid-e2e")) {
        await route.fulfill({
          status: 200,
          headers: corsHeaders,
          contentType: "application/json",
          body: JSON.stringify({
            name: "projects/mock-project/databases/(default)/documents/users/test-user-uid-e2e",
            fields: {
              uid: { stringValue: "test-user-uid-e2e" },
              displayName: { stringValue: "E2E User" },
              membershipTier: { stringValue: "pro" },
              onboardingCompleted: { booleanValue: true },
            },
          }),
        });
        return;
      }

      if (url.includes("generateContentStream")) {
        let userMessage = "";
        let contents: any[] = [];
        try {
          const parsed = JSON.parse(route.request().postData() || "{}");
          contents = Array.isArray(parsed.contents) ? parsed.contents : [];
          console.log("[E2E mock DEBUG CONTENTS 2] ->", JSON.stringify(contents));
          const userContents = contents.filter((c: any) => c?.role === "user");
          const userTextContents = userContents.filter((c: any) =>
            c?.parts?.some((p: any) => p?.text && p.text.trim() && !p.text.trim().startsWith("Continue."))
          );
          const lastUser = userTextContents.length > 0
            ? userTextContents[userTextContents.length - 1]
            : userContents[userContents.length - 1];
          userMessage = lastUser?.parts?.map((p: any) => p?.text || "").join(" ") || "";
        } catch (error) {
          console.log(`[E2E] Failed to parse generateContentStream payload: ${(error as Error).message}`);
        }

        const lower = userMessage.toLowerCase();
        console.log("[E2E mock] contents array 2:", JSON.stringify(contents));
        let text = "*(Analysis complete)*";
        const functionCalls: Array<{ name: string; args: Record<string, unknown> }> = [];

        const pushSeat = (agentId: string) => {
          functionCalls.push({ name: "seat_agent", args: { targetAgentId: agentId } });
        };

        const pushUnseat = (agentId: string) => {
          functionCalls.push({ name: "unseat_agent", args: { targetAgentId: agentId } });
        };

        if (lower.includes("bring in marketing and finance")) {
          text = "[Executor]: Hello! I will seat Marketing and Finance at the table immediately to begin our campaign strategy session.";
          pushSeat("marketing");
          pushSeat("finance");
        } else if (lower.includes("how much should we spend") || lower.includes("spend on this campaign")) {
          text = "[Marketing Dept.]: We propose a $5,000 budget targeting TikTok ads and playlist pitching to support the upcoming release. [Finance Dept.]: A $5,000 marketing expense fits within our seasonal cash flow limits. However, we should secure contract splits first.";
        } else if (lower.includes("bring in legal") || lower.includes("check the agreements") || lower.includes("legal")) {
          text = "[Executor]: Bringing Legal into the discussion to review the campaign split sheet agreements.";
          pushSeat("legal");
        } else if (lower.includes("good to go") || lower.includes("excused") || lower.includes("thank you")) {
          text = "[Executor]: Marketing and Finance, thank you for the budget details. You are excused.";
          pushUnseat("marketing");
          pushUnseat("finance");
        } else if (lower.includes("split sheet") || lower.includes("templates are we using")) {
          text = "[Executor]: Directing the templates inquiry to our Legal department.";
        } else if (lower.includes("marketing visual") || lower.includes("creative and video") || lower.includes("visual for this campaign")) {
          text = "[Executor]: Summoning Creative Director and Video Agent to design marketing visuals.";
          pushSeat("creative");
          pushSeat("video");
        } else if (lower.includes("social copy") || lower.includes("social and publicist") || lower.includes("press release")) {
          text = "[Executor]: Summoning Social and Publicist agents to outline copy and press releases.";
          pushSeat("social");
          pushSeat("publicist");
        } else if (lower.includes("artistic vibe") || lower.includes("brand and music") || lower.includes("align on")) {
          text = "[Executor]: Summoning Brand and Music Directors to align on the artistic vibe.";
          pushSeat("brand");
          pushSeat("music");
        } else if (contents.some((c: any) => c?.role === 'function' || (c?.parts && c.parts.some((p: any) => p?.functionResponse)))) {
          text = "[Publicist]: Here is your pitch: MOCK_DATA_FROM_MCP_SERVER.";
        } else if (lower.includes("generate a playlist pitch")) {
          text = "[Publicist]: Generating the pitch...";
          functionCalls.push({ name: "generate_playlist_pitch", args: { releaseId: "track-123", targetPlaylist: "RapCaviar" } });
        } else if (lower.includes("clear the table") || lower.includes("done for today")) {
          text = "[Executor]: Excusing all remaining agents.";
          ["legal", "creative", "video", "social", "publicist", "brand", "music"].forEach(pushUnseat);
        }


        await route.fulfill({
          status: 200,
          headers: corsHeaders,
          contentType: "text/event-stream",
          body: aiStreamBody({ text, functionCalls }),
        });
        return;
      }

      // Mock all reads (collection or document)
      if (method === "GET") {
        const isCollection = !url.includes('/documents/') || url.split('/').length % 2 === 0;
        
        await route.fulfill({
          status: 200,
          headers: corsHeaders,
          contentType: "application/json",
          body: JSON.stringify(isCollection ? { documents: [] } : {
            name: url.split("?")[0].replace("https://firestore.googleapis.com/v1/", ""),
            fields: {},
            createTime: new Date().toISOString(),
            updateTime: new Date().toISOString()
          }),
        });
        return;
      }

      // Mock runQuery (POST)
      if (url.includes(":runQuery")) {
        await route.fulfill({
          status: 200,
          headers: corsHeaders,
          contentType: "application/json",
          body: JSON.stringify([]),
        });
        return;
      }

      // Mock all writes (addDoc/updateDoc/setDoc) → return a fake document reference.
      // This unblocks distributionService.createTask() and other Firestore writes
      // that would otherwise hang indefinitely in the offline CI environment.
      if (method === "POST" || method === "PATCH") {
        await route.fulfill({
          status: 200,
          headers: corsHeaders,
          contentType: "application/json",
          body: JSON.stringify({
            name: url.split("?")[0].replace("https://firestore.googleapis.com/v1/", "") || `projects/mock-project/databases/(default)/documents/mock-collection/mock-doc-${Date.now()}`,
            fields: {},
            createTime: new Date().toISOString(),
            updateTime: new Date().toISOString(),
          }),
        });
        return;
      }

      // Fallthrough: block DELETE and other methods silently
      await route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: "application/json",
        body: "{}",
      });
    });

    // Intercept AI API calls to prevent real token spend
    await page.route(
      /.*(firebasevertexai|generativelanguage)\.googleapis\.com.*/,
      async (route) => {
        const url = route.request().url();
        console.log(`[E2E] Intercepted Vertex AI: ${url}`);

        if (route.request().method() === "OPTIONS") {
          await route.fulfill({ status: 204, headers: corsHeaders });
          return;
        }

        const postData = route.request().postData() || "";
        const hasUpdateProfileTool = postData.includes("updateProfile");
        const hasSeatFinanceTool = postData.toLowerCase().includes("financial department") || postData.toLowerCase().includes("finance");
        const hasClearTable = postData.toLowerCase().includes("clear the table");

        const parts: Array<{
          text?: string;
          functionCall?: Record<string, unknown>;
        }> = [];

        if (hasClearTable) {
          parts.push({ text: "Clearing the table." });
          const agentsToUnseat = ["creative", "video", "social", "publicist", "brand", "music", "legal", "generalist"];
          for (const agent of agentsToUnseat) {
            parts.push({
              functionCall: {
                name: "unseat_agent",
                args: { targetAgentId: agent }
              }
            });
          }
        } else if (hasSeatFinanceTool) {
          parts.push({
            text: "Calling seat_agent for finance.",
          });
          parts.push({
            functionCall: {
              name: "seat_agent",
              args: {
                targetAgentId: "finance"
              }
            }
          });
        } else {
          parts.push({
            text: "Awesome! I've updated your brand kit with those details. You're ready to go!",
          });
        }

        if (hasUpdateProfileTool) {
          parts.push({
            functionCall: {
              name: "updateProfile",
              args: {
                bio: "I am 22 and I make loud, distorted bubblegum bass music inspired by SOPHIE.",
                colors: ["Neon Pink", "Black"],
                social_instagram: "@glitched_official",
                brand_description: "Loud, distorted bubblegum bass.",
                career_stage: "Just starting out",
                goals: ["Grow fanbase", "Get playlisted"],
              },
            },
          });
        }

        const aiResponseObj = {
          candidates: [
            {
              content: {
                role: "model",
                parts: parts,
              },
              finishReason: "STOP",
            },
          ],
        };

        if (url.includes("streamGenerateContent")) {
          // Ensure Server-Sent Events (SSE) payload formatting to unblock the client parser
          if (url.includes("alt=sse")) {
            await route.fulfill({
              status: 200,
              headers: corsHeaders,
              contentType: "text/event-stream",
              body: `data: ${JSON.stringify(aiResponseObj)}\n\n`,
            });
            return;
          } else {
            // Sometimes just a JSON array is expected for non-SSE streams in legacy Vertex
            await route.fulfill({
              status: 200,
              headers: corsHeaders,
              contentType: "application/json",
              body: JSON.stringify([aiResponseObj]),
            });
            return;
          }
        }

        // Normal generateContent
        await route.fulfill({
          status: 200,
          headers: corsHeaders,
          contentType: "application/json",
          body: JSON.stringify(aiResponseObj),
        });
      },
    );

    // Intercept ragProxy API calls to prevent 401s during E2E with mocked auth
    await page.route(/.*(ragProxy|localhost:3001).*/, async (route) => {
      const url = route.request().url();
      console.log(`[E2E] Intercepted RAG Proxy: ${url}`);

      if (route.request().method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: corsHeaders });
        return;
      }

      if (url.includes("fileSearchStores")) {
        if (
          route.request().method() === "POST" &&
          !url.includes(":importFile")
        ) {
          await route.fulfill({
            status: 200,
            headers: corsHeaders,
            contentType: "application/json",
            body: JSON.stringify({ name: "fileSearchStores/mock-e2e-store" }),
          });
          return;
        }
        if (route.request().method() === "GET") {
          await route.fulfill({
            status: 200,
            headers: corsHeaders,
            contentType: "application/json",
            body: JSON.stringify({
              fileSearchStores: [
                {
                  name: "fileSearchStores/mock-e2e-store",
                  displayName: "indii Default Store",
                },
              ],
            }),
          });
          return;
        }
      }

      if (url.includes("importFile")) {
        await route.fulfill({
          status: 200,
          headers: corsHeaders,
          contentType: "application/json",
          body: JSON.stringify({ name: "operations/mock-op", done: true }),
        });
        return;
      }

      // Default success for others (e.g. generateContent)
      let defaultText = "Mock RAG Response";
      try {
        const bodyText = route.request().postData() || "";
        if (bodyText.includes("intent") && (bodyText.includes("discussion") || bodyText.includes("BOARDROOM_INTENT"))) {
          defaultText = JSON.stringify({ intent: "discussion", confidence: 0.95 });
        }
      } catch {
        // ignore
      }
      await route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: "application/json",
        body: JSON.stringify({
          candidates: [
            {
              content: {
                role: "model",
                parts: [{ text: defaultText }],
              },
            },
          ],
        }),
      });
    });

    // Intercept Gemini API file uploads (which go to a different path sometimes)
    await page.route("**/*upload/v1beta/files*", async (route) => {
      console.log(`[E2E] Intercepted RAG Upload: ${route.request().url()}`);
      if (route.request().method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: corsHeaders });
        return;
      }
      await route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: "application/json",
        body: JSON.stringify({
          file: { name: "files/mock-file-123", state: "ACTIVE" },
        }),
      });
    });

    // Intercept Gemini API get file requests. Never the Studio's own origin:
    // on the dev server "/src/modules/files/FileDashboard.tsx" is the Files
    // module's source, and a JSON answer there stops the module loading.
    const studioOrigin = new URL(origin).origin;
    await page.route((url) => url.origin !== studioOrigin && /\/files\/[^/]+$/.test(url.pathname), async (route) => {
      console.log(`[E2E] Intercepted RAG getFile: ${route.request().url()}`);
      if (route.request().method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: corsHeaders });
        return;
      }
      await route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: "application/json",
        body: JSON.stringify({
          name: "files/mock-file-123",
          state: "ACTIVE"
        }),
      });
    });

    // Intercept Gemini API File Search Stores
    await page.route("**/*fileSearchStores*", async (route) => {
      const url = route.request().url();
      console.log(`[E2E] Intercepted fileSearchStores: ${url}`);
      if (route.request().method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: corsHeaders });
        return;
      }

      if (url.includes("importFile")) {
        await route.fulfill({
          status: 200,
          headers: corsHeaders,
          contentType: "application/json",
          body: JSON.stringify({ name: "operations/mock-op", done: true }),
        });
        return;
      }

      if (route.request().method() === "POST") {
        await route.fulfill({
          status: 200,
          headers: corsHeaders,
          contentType: "application/json",
          body: JSON.stringify({ name: "fileSearchStores/mock-e2e-store" }),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: "application/json",
        body: JSON.stringify({
          fileSearchStores: [
            {
              name: "fileSearchStores/mock-e2e-store",
              displayName: "indii Default Store",
            },
          ],
        }),
      });
    });

    // Intercept Firebase Auth (Identity Toolkit) API — prevents real auth calls hanging in CI
    await page.route("**/identitytoolkit.googleapis.com/**", async (route) => {
      const url = route.request().url();
      console.log(`[E2E] Intercepted Identity Toolkit: ${url}`);

      if (route.request().method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: corsHeaders });
        return;
      }

      // Mock signInWithPassword / signUp / lookup
      if (url.includes("signInWithPassword") || url.includes("signUp")) {
        await route.fulfill({
          status: 200,
          headers: corsHeaders,
          contentType: "application/json",
          body: JSON.stringify({
            localId: "test-user-uid-e2e",
            email: "e2e@indii.test",
            displayName: "E2E Test User",
            idToken: "eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJpc3MiOiJodHRwczovL3NlY3VyZXRva2VuLmdvb2dsZS5jb20vaW5kaWktbXVzaWMtZm91bmRlciIsImF1ZCI6ImluZGlpLW11c2ljLWZvdW5kZXIiLCJhdXRoX3RpbWUiOjE3MDAwMDAwMDAsInVzZXJfaWQiOiJ0ZXN0LXVzZXItdWlkLWUyZSIsInN1YiI6InRlc3QtdXNlci11aWQtZTJlIiwiaWF0IjoxNzAwMDAwMDAwLCJleHAiOjE4MDAwMDAwMDAsImVtYWlsIjoiZTJlQGluZGlpLnRlc3QiLCJlbWFpbF92ZXJpZmllZCI6dHJ1ZSwiZmlyZWJhc2UiOnsiaWRlbnRpdGllcyI6eyJlbWFpbCI6WyJlMmVAaW5kaWkudGVzdCJdfSwic2lnbl9pbl9wcm92aWRlciI6InBhc3N3b3JkIn19.signature",
            refreshToken: "mock-refresh-token-e2e",
            expiresIn: "3600",
          }),
        });
        return;
      }

      // Mock getAccountInfo (lookup)
      if (url.includes("getAccountInfo") || url.includes("lookup")) {
        await route.fulfill({
          status: 200,
          headers: corsHeaders,
          contentType: "application/json",
          body: JSON.stringify({
            users: [
              {
                localId: "test-user-uid-e2e",
                email: "e2e@indii.test",
                displayName: "E2E Test User",
                emailVerified: true,
                providerUserInfo: []
              },
            ],
          }),
        });
        return;
      }

      // Default: return empty success for any other Identity Toolkit calls
      await route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: "application/json",
        body: JSON.stringify({}),
      });
    });

    // Intercept Secure Token API — prevents token refresh hangs
    await page.route("**/securetoken.googleapis.com/**", async (route) => {
      console.log(`[E2E] Intercepted Secure Token: ${route.request().url()}`);

      if (route.request().method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: corsHeaders });
        return;
      }

      await route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: "application/json",
        body: JSON.stringify({
          access_token: "mock-access-token-e2e",
          expires_in: "3600",
          token_type: "Bearer",
          refresh_token: "mock-refresh-token-e2e",
          id_token: "eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJpc3MiOiJodHRwczovL3NlY3VyZXRva2VuLmdvb2dsZS5jb20vaW5kaWktbXVzaWMtZm91bmRlciIsImF1ZCI6ImluZGlpLW11c2ljLWZvdW5kZXIiLCJhdXRoX3RpbWUiOjE3MDAwMDAwMDAsInVzZXJfaWQiOiJ0ZXN0LXVzZXItdWlkLWUyZSIsInN1YiI6InRlc3QtdXNlci11aWQtZTJlIiwiaWF0IjoxNzAwMDAwMDAwLCJleHAiOjE4MDAwMDAwMDAsImVtYWlsIjoiZTJlQGluZGlpLnRlc3QiLCJlbWFpbF92ZXJpZmllZCI6dHJ1ZSwiZmlyZWJhc2UiOnsiaWRlbnRpdGllcyI6eyJlbWFpbCI6WyJlMmVAaW5kaWkudGVzdCJdfSwic2lnbl9pbl9wcm92aWRlciI6InBhc3N3b3JkIn19.signature",
          user_id: "test-user-uid-e2e",
          project_id: "mock-project",
        }),
      });
    });

    // Intercept FCM Registrations API — prevents messaging registration hangs
    await page.route("**/fcmregistrations.googleapis.com/**", async (route) => {
      console.log(
        `[E2E] Intercepted FCM Registrations: ${route.request().url()}`,
      );

      if (route.request().method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: corsHeaders });
        return;
      }

      await route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: "application/json",
        body: JSON.stringify({ token: "mock-fcm-token-e2e" }),
      });
    });

    // Intercept Firebase Analytics / App Check APIs — prevents telemetry hangs
    await page.route("**/firebaselogging.googleapis.com/**", async (route) => {
      await route.fulfill({ status: 200, headers: corsHeaders, body: "{}" });
    });
    await page.route(
      url => url.hostname.includes('firebase.googleapis.com') || url.hostname.includes('content-firebaseappcheck.googleapis.com'),
      async (route) => {
        if (route.request().method() === "OPTIONS") {
          await route.fulfill({ status: 204, headers: corsHeaders });
          return;
        }
        await route.fulfill({
          status: 200,
          headers: corsHeaders,
          contentType: "application/json",
          body: JSON.stringify({ token: "mock-app-check-token", ttl: "3600s" }),
        });
      }
    );

    // Intercept Firebase Installations API
    await page.route("**/*installations.googleapis.com/**", async (route) => {
      console.log(
        `[E2E] Intercepted Installations API: ${route.request().url()}`,
      );
      if (route.request().method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: corsHeaders });
        return;
      }
      await route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: "application/json",
        body: JSON.stringify({
          name: "projects/mock-project/installations/mock-installation",
          fid: "mock-installation-id",
          refreshToken: "mock-refresh-token",
          authToken: {
            token: "mock-auth-token",
            expiresIn: "604800s",
          },
        }),
      });
    });

    // Inject Mocks BEFORE navigation using a typed cast to avoid `any`
    await page.addInitScript(() => {
      const w = window as unknown as E2EWindowGlobals;

      w.electronAPI = {
        getPlatform: () => Promise.resolve("darwin"),
        getAppVersion: () => Promise.resolve("0.1.0-e2e"),
        showNotification: () => { },
        selectFile: () => Promise.resolve("/tmp/mock-audio.wav"),
        audio: {
          analyze: () =>
            Promise.resolve({
              status: "success",
              streams: [{ sample_rate: "44100", bits_per_sample: 16 }],
            }),
        },
        credentials: {
          save: () => Promise.resolve(),
          get: () => Promise.resolve({}),
          delete: () => Promise.resolve(true),
        },
        sftp: {
          connect: () => Promise.resolve({ success: true }),
          connectDistributor: () => Promise.resolve({ success: true }),
          disconnect: () => Promise.resolve(),
          isConnected: () => Promise.resolve(true),
          uploadDirectory: () => Promise.resolve({ success: true }),
        },
        distribution: {
          validateMetadata: () =>
            Promise.resolve({
              success: true,
              report: {
                valid: true,
                errors: [],
                warnings: [],
                summary: "Mock QC Pass",
              },
            }),
          generateISRC: () =>
            Promise.resolve({ success: true, isrc: "US-IND-24-00001" }),
          generateUPC: () =>
            Promise.resolve({ success: true, upc: "123456789012" }),
          generateDDEX: () =>
            Promise.resolve({ success: true, xml: "<DDEX/>" }),
          submitRelease: () =>
            Promise.resolve({
              success: true,
              report: { status: "COMPLETE", sftp_skipped: true },
            }),
          onSubmitProgress: (cb) => {
            setTimeout(() => cb({ step: "COMPLETE", progress: 100 }), 100);
            return () => { };
          },
        },
      };

      // Inject mocked Firebase Auth state
      w.FIREBASE_E2E_MOCK = true;
      w.FIREBASE_USER_MOCK = {
        uid: "test-user-uid-e2e",
        email: "wiil@indii.music",
        displayName: "E2E Test User",
        isAnonymous: false,
        getIdToken: () => Promise.resolve("eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJpc3MiOiJodHRwczovL3NlY3VyZXRva2VuLmdvb2dsZS5jb20vaW5kaWktbXVzaWMtZm91bmRlciIsImF1ZCI6ImluZGlpLW11c2ljLWZvdW5kZXIiLCJhdXRoX3RpbWUiOjE3MDAwMDAwMDAsInVzZXJfaWQiOiJ0ZXN0LXVzZXItdWlkLWUyZSIsInN1YiI6InRlc3QtdXNlci11aWQtZTJlIiwiaWF0IjoxNzAwMDAwMDAwLCJleHAiOjE4MDAwMDAwMDAsImVtYWlsIjoid2lpbEBpbmRpaS5tdXNpYyIsImVtYWlsX3ZlcmlmaWVkIjp0cnVlLCJmaXJlYmFzZSI6eyJpZGVudGl0aWVzIjp7ImVtYWlsIjpbIndpaWxAaW5kaWkubXVzaWMiXX0sInNpZ25faW5fcHJvdmlkZXIiOiJwYXNzd29yZCJ9fQ.signature"),
      };

      // Signal FirestoreService to use E2E bypass (skips addDoc/updateDoc network calls)
      try {
        localStorage.setItem("FIREBASE_E2E_MOCK", "true");
        // Prevent onboarding wizard from hijacking navigation
        localStorage.setItem("onboarding_dismissed", "true");
        // Dismiss the first-run guided tour overlay
        localStorage.setItem("indii_tour_completed_v1", "true");
        // Dismiss cookie consent banner so it doesn't overlay test targets
        // IMPORTANT: Must match ConsentPreferences interface exactly (requires version >= 1)
        localStorage.setItem("indii_cookie_consent", JSON.stringify({
          essential: true,
          analytics: false,
          errorTracking: false,
          marketing: false,
          timestamp: new Date().toISOString(),
          version: 1,
        }));
        // Pre-populate distributor connections so fetchDistributors() skips real network calls.
        // This prevents the 60s+ timeout from 4 distributors × 3 retry attempts.
        localStorage.setItem("E2E_DISTRIBUTOR_CONNECTIONS", JSON.stringify([
          { distributorId: "distrokid", isConnected: false, features: { canConnect: false, canCreateRelease: true, canUpdateRelease: false, canTakedown: false, canFetchEarnings: true, canFetchAnalytics: false } },
          { distributorId: "tunecore", isConnected: false, features: { canConnect: false, canCreateRelease: true, canUpdateRelease: false, canTakedown: false, canFetchEarnings: true, canFetchAnalytics: false } },
          { distributorId: "cdbaby", isConnected: false, features: { canConnect: false, canCreateRelease: true, canUpdateRelease: false, canTakedown: false, canFetchEarnings: true, canFetchAnalytics: false } },
          { distributorId: "symphonic", isConnected: false, features: { canConnect: true, canCreateRelease: true, canUpdateRelease: false, canTakedown: false, canFetchEarnings: true, canFetchAnalytics: false } },
        ]));
      } catch (e) {
        // Ignore if localStorage is unavailable
      }

      // Inject CSS override to prevent any driver.js or driver overlays from intercepting pointer events during E2E tests
      try {
        const style = document.createElement('style');
        style.innerHTML = `
          .driver-overlay, .driver-popover, .driver-overlay-animated, .driver-popover-arrow, .driver-popover-backdrop {
            display: none !important;
            pointer-events: none !important;
          }
        `;
        document.documentElement.appendChild(style);
      } catch (e) {
        // Ignore errors
      }
    });

    await page.goto("/", { waitUntil: "domcontentloaded" });

    // Explicitly write localStorage values on the page origin to guarantee they are set
    await page.evaluate(() => {
      try {
        localStorage.setItem("FIREBASE_E2E_MOCK", "true");
        localStorage.setItem("onboarding_dismissed", "true");
        localStorage.setItem("indii_tour_completed_v1", "true");
        localStorage.setItem("indii_cookie_consent", JSON.stringify({
          essential: true,
          analytics: false,
          errorTracking: false,
          marketing: false,
          timestamp: new Date().toISOString(),
          version: 1,
        }));
      } catch (e) {
        console.error("Failed to set localStorage in authedPage evaluation:", e);
      }
    });

    // Wait for either the app-container OR the email input to be visible, showing the page has loaded
    const appContainer = page.getByTestId('app-container');
    const emailInput = page.locator('input[type="email"]').first(); // bypass-strict: form input may coexist with background modal or duplicate field
    
    try {
      // Use Playwright's native locator.or() to avoid dangling rejected promises from Promise.race
      await appContainer.or(emailInput).waitFor({ state: 'visible', timeout: 45000 });
    } catch (e) {
      console.log("[E2E] App load timeout. Neither login form nor app container was visible after 45s.");
    }
    
    if (await emailInput.isVisible().catch(() => false)) {
      console.log("[E2E] App login form visible. Performing manual login...");
      await emailInput.fill('e2e@indii.test');
      const passwordInput = page.locator('input[type="password"]').first(); // bypass-strict: form input may coexist with background modal or duplicate field
      if (await passwordInput.isVisible().catch(() => false)) {
          await passwordInput.fill('password123');
      }
      await page.locator('form button[type="submit"]').first().click(); // bypass-strict: action button may appear in multiple responsive viewports or action bars
      
      // Wait for dashboard to be visible to confirm login
      await appContainer.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {
          console.log("[E2E] App container not found after manual login click!");
      });
    } else if (await appContainer.isVisible().catch(() => false)) {
      console.log("[E2E] App container already visible. Already authenticated.");
    }
}

export const test = base.extend<AuthFixtures>({
  authedPage: async ({ page }, use) => {
    await setupE2EPage(page);
    // eslint-disable-next-line react-hooks/rules-of-hooks
    await use(page);
  },
});

export { expect } from "@playwright/test";
