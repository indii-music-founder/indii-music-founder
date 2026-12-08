import { expect, type Page } from '@playwright/test';
import { join } from 'path';
import { aiStreamBody } from './aiStream';

// STRUCTURAL ONLY: these scenarios inject store state and intercept AI calls;
// they do not represent a genuine account or customer service journey.

/** What the AI mock needs to know about the scenario it serves. */
type MockState = {
    /** The prompt the scenario last submitted; the mock answers by it. */
    activePrompt: string;
    /** Agents the Conductor has asked to unseat during the "clear the table" turn. */
    unseated: Set<string>;
};

/**
 * Answers the studio's model calls for the Boardroom scenario: the Conductor seats
 * and unseats departments by the prompt, each seated department replies in its
 * own voice, and utility calls (guidelines, autorater, embeddings) get fixed answers.
 */
async function installBoardroomAiMock(page: Page, state: MockState): Promise<void> {
    await page.route(
        /.*(firebasevertexai|generativelanguage|ragProxy|cloudfunctions\.net\/generateContentStream|:5001\/.*\/generateContentStream).*/,
        async (route) => {
            const method = route.request().method();
            if (method === 'OPTIONS') {
                await route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*' } });
                return;
            }                const url = route.request().url();
            if (url.includes('fileSearchStores')) {
                console.log(`[E2E:MockAI] Intercepted fileSearchStores request: ${method} ${url}`);
                const mockResponse = {
                    fileSearchStores: [
                        {
                            name: "projects/indii-music-founder/locations/us-central1/fileSearchStores/mock-store-default",
                            displayName: "indii Store - default"
                        },
                        {
                            name: "projects/indii-music-founder/locations/us-central1/fileSearchStores/mock-store-global",
                            displayName: "indii Default Store"
                        }
                    ],
                    name: "projects/indii-music-founder/locations/us-central1/fileSearchStores/mock-store-default"
                };
                await route.fulfill({
                    status: 200,
                    headers: {
                        'Access-Control-Allow-Origin': '*',
                        'Access-Control-Allow-Headers': '*',
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify(mockResponse)
                });
                return;
            }
            if (url.includes('embedContent') || url.includes('batchEmbedContents')) {
                console.log(`[E2E:MockAI] Intercepted embedding request to URL: ${url}. Returning mock values.`);
                const mockEmbeddingResponse = url.includes('batchEmbedContents') 
                    ? { embeddings: [{ values: Array(768).fill(0.01) }] }
                    : { embedding: { values: Array(768).fill(0.01) } };
                await route.fulfill({
                    status: 200,
                    headers: {
                        'Access-Control-Allow-Origin': '*',
                        'Access-Control-Allow-Headers': '*',
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify(mockEmbeddingResponse)
                });
                return;
            }
            const postData = route.request().postData() || '';
            console.log(`[E2E:MockAI] Intercepted request. Payload size: ${postData.length} chars.`);

            if (!postData) {
                await route.continue();
                return;
            }

            // Parse the user message, system instruction, and agent ID from the payload
            let userMessage = '';
            let systemInstructionText = '';
            let extractedAgentId = '';
            try {
                const parsed = JSON.parse(postData);
                const contents = parsed.contents || [];
                const userContents = contents.filter((c: any) => c.role === 'user');
                if (userContents.length > 0) {
                    // Find the last user content that actually contains non-empty text parts and does NOT start with "Continue." to handle tool loops correctly
                    const userTextContents = userContents.filter((c: any) => 
                        c.parts?.some((p: any) => p.text && p.text.trim() && !p.text.trim().startsWith('Continue.'))
                    );
                    const lastUser = userTextContents.length > 0 ? userTextContents[userTextContents.length - 1] : userContents[userContents.length - 1];
                    userMessage = lastUser.parts?.map((p: any) => p.text || '').join(' ') || '';
                }
                const systemInstructionObj = parsed.systemInstruction || parsed.system_instruction || parsed.config?.systemInstruction || parsed.config?.system_instruction;
                if (systemInstructionObj?.parts?.[0]?.text) {
                    systemInstructionText = systemInstructionObj.parts[0].text;
                } else if (typeof systemInstructionObj === 'string') {
                    systemInstructionText = systemInstructionObj;
                }

                // Attempt to extract agent ID from the context block in the payload
                // In indii, context is serialized inside the prompt or history contents as JSON
                const match = postData.match(/"agentId":\s*"([^"]+)"/);
                if (match) {
                    extractedAgentId = match[1];
                }
            } catch (e) {
                console.error('[E2E:MockAI] Failed to parse postData:', e);
            }
            console.log(`[E2E:MockAI] Extracted User Message: "${userMessage.substring(0, 80)}..."`);
            console.log(`[E2E:MockAI] Extracted Agent ID: "${extractedAgentId}"`);

            // 1. Check if this is an Autorater request (which expects structured JSON matching scorecard)
            if (userMessage.includes('Intelligence Autorater') || postData.includes('overallPass') || postData.includes('goalCompletion')) {
                console.log('[E2E:MockAI] Intercepted Autorater request. Returning mock scorecard.');
                const scorecard = {
                    goalCompletion: 10,
                    adherence: 10,
                    coherence: 10,
                    toolEfficiency: 10,
                    reasoning: "Mock evaluation trace passes.",
                    overallPass: true
                };
                const autoraterResponse = {
                    candidates: [
                        {
                            content: {
                                role: 'model',
                                parts: [
                                    { text: JSON.stringify(scorecard) }
                                ]
                            },
                            finishReason: 'STOP'
                        }
                    ]
                };
                await route.fulfill({
                    status: 200,
                    headers: {
                        'Access-Control-Allow-Origin': '*',
                        'Access-Control-Allow-Headers': '*',
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify(autoraterResponse)
                });
                return;
            }
            // 1.5. Check if this is a utility/helper request (like guidelines extraction or search)
            // Keep this narrow so normal boardroom prompts still reach the seating state machine.
            const isUtilityRequest = (
                userMessage.includes('Extract any') ||
                userMessage.includes('guidelines') ||
                userMessage.includes('conflicting restrictions')
            );

            if (!state.activePrompt && isUtilityRequest && !userMessage.includes('Intelligence Autorater') && !postData.includes('overallPass')) {
                console.log(`[E2E:MockAI] Fulfilling short utility request (size: ${postData.length} chars).`);
                let utilityText = "*(Analysis complete)*";
                if (postData.includes('Extract any') || userMessage.includes('Extract any')) {
                    utilityText = "No conflicting guidelines or specific restrictions found.";
                }
                const utilityResponse = {
                    candidates: [
                        {
                            content: {
                                role: 'model',
                                parts: [
                                    { text: utilityText }
                                ]
                            },
                            finishReason: 'STOP'
                        }
                    ]
                };
                await route.fulfill({
                    status: 200,
                    headers: {
                        'Access-Control-Allow-Origin': '*',
                        'Access-Control-Allow-Headers': '*',
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify(utilityResponse)
                });
                return;
            }

            // 2. The request is the prompt the scenario last submitted (state.activePrompt), for 100% fidelity
            const actualRequest = state.activePrompt;
            console.log(`[E2E:MockAI] Extracted Actual Request from Test Scope: "${actualRequest}"`);
            console.log(`[E2E:MockAI] Extracted System Instruction: "${(systemInstructionText || '').substring(0, 100)}..."`);

            // Prioritize matching executing agent ID by checking the system instruction first
            // 1. Tool loops or continuations ALWAYS belong to the Conductor (generalist) in this boardroom spec
            let executingAgentId = 'generalist';
            const first1500 = userMessage.substring(0, 1500);

            const isUnseatCommand = actualRequest.toLowerCase().includes('done for today') || actualRequest.toLowerCase().includes('clear the table');

            if (isUnseatCommand) {
                executingAgentId = 'generalist';
            }
            else if (userMessage.includes('Continue. Previous output:') || userMessage.includes('Continue.') || postData.includes('functionCall') || postData.includes('function_call') || postData.includes('functionResponse') || postData.includes('function_response')) {
                executingAgentId = 'generalist';
            }
            // 2. Check if the prompt belongs to the Conductor first to prevent spoke agent name match hijackings
            else if (userMessage.includes('indii Conductor') || userMessage.includes('Conductor — System Prompt') || userMessage.includes('Conductor — Hub-and-Spoke') || (systemInstructionText && (systemInstructionText.includes('indii Conductor') || systemInstructionText.includes('Conductor — System Prompt')))) {
                executingAgentId = 'generalist';
            }
            // 3. Otherwise, check spoke agent signatures
            else {
                const checkStr = (systemInstructionText || '') + '\n' + first1500;
                if (checkStr.includes('Music Industry Legal Specialist') || checkStr.includes('Legal Director') || checkStr.includes('Legal Specialist') || checkStr.includes('Legal Counsel') || checkStr.includes('General Counsel')) {
                    executingAgentId = 'legal';
                } else if (checkStr.includes('Music Campaign Manager') || checkStr.includes('Campaign Manager') || checkStr.includes('Marketing Director') || checkStr.includes('Marketing Agent')) {
                    executingAgentId = 'marketing';
                } else if (checkStr.includes('Music Industry Finance Specialist') || checkStr.includes('Finance Specialist') || checkStr.includes('Finance Director') || checkStr.includes('Finance Agent')) {
                    executingAgentId = 'finance';
                } else if (checkStr.includes('Creative Director')) {
                    executingAgentId = 'creative';
                } else if (checkStr.includes('Video Agent') || checkStr.includes('Video Director')) {
                    executingAgentId = 'video';
                } else if (checkStr.includes('Social Agent') || checkStr.includes('Social Media')) {
                    executingAgentId = 'social';
                } else if (checkStr.includes('Publicist Agent') || checkStr.includes('Publicist Director')) {
                    executingAgentId = 'publicist';
                } else if (checkStr.includes('Brand Agent') || checkStr.includes('Brand Director')) {
                    executingAgentId = 'brand';
                } else if (checkStr.includes('Music Director') || checkStr.includes('Music Agent')) {
                    executingAgentId = 'music';
                }
            }

            // Fallback: Extract executing agent ID from agentIdentity card by finding the LAST match in the payload
            if (!isUnseatCommand && executingAgentId === 'generalist' && !userMessage.includes('Continue. Previous output:') && !userMessage.includes('Continue.')) {
                const identityMatches = [...postData.matchAll(/agentIdentity\\*"\s*:\s*\{\s*[^}]+?agentId\\*"\s*:\s*\\*"([^"\\]+)/gi)];
                if (identityMatches.length > 0) {
                    const lastMatch = identityMatches[identityMatches.length - 1];
                    executingAgentId = lastMatch[1].toLowerCase();
                }
            }
            console.log(`[E2E:MockAI] Detected Executing Agent ID: "${executingAgentId}"`);

            const isSpoke = executingAgentId !== 'generalist';
            const isConductor = !isSpoke;
            console.log(`[E2E:MockAI] Evaluated isConductor: ${isConductor}`);
            let parts: any[] = [];

            const normalized = postData.toLowerCase();
            const hasUnseated = (agentId: string) => {
                return normalized.includes(`unseated the ${agentId} agent`) || 
                       normalized.includes(`successfully unseated the ${agentId}`);
            };

            if (!isConductor) {
                let responseText = "*(Specialist review complete)*";
                if (executingAgentId === 'marketing') {
                    responseText = "[Marketing Dept.]: We propose a $5,000 budget targeting TikTok ads and playlist pitching to support the upcoming release.";
                } else if (executingAgentId === 'finance') {
                    responseText = "[Finance Dept.]: A $5,000 marketing expense fits within our seasonal cash flow limits. However, we should secure contract splits first.";
                } else if (executingAgentId === 'legal') {
                    responseText = "[Legal Dept.]: The visual split sheet agreement is drafted with a standard 50/50 split between producer and artist. Ready to send for signature.";
                } else if (executingAgentId === 'creative') {
                    responseText = "[Creative Director]: The design mockup utilizes neon glassmorphism backgrounds.";
                } else if (executingAgentId === 'video') {
                    responseText = "[Video Agent]: Generating a 5-second dynamic teaser matching the aesthetic.";
                } else if (executingAgentId === 'social') {
                    responseText = "[Social Agent]: I have drafted 3 Instagram caption templates with trending music hashtags.";
                } else if (executingAgentId === 'publicist') {
                    responseText = "[Publicist Agent]: Press release draft is finalized for standard distribution outlets.";
                } else if (executingAgentId === 'brand') {
                    responseText = "[Brand Agent]: I recommend a sleek, dark-mode visual theme with vibrant accent highlights.";
                } else if (executingAgentId === 'music') {
                    responseText = "[Music Director]: Pinned to the 'Neon Phantom' vibe. We'll use custom synth bass hooks.";
                }
                parts = [{ text: responseText }];
                console.log(`[E2E:MockAI] Spoke Agent response simulated for Executing ID "${executingAgentId}". Text length: ${responseText.length}`);
            } else {
                // A Boardroom agent gets two steps (server BOARDROOM_MAX_ITERATIONS_PER_AGENT = 2)
                // and tools are withheld on the final one, so the Conductor requests a turn's
                // roster changes together (parallel function calls), then summarizes.
                const rosterToolStepDone = /\[Tool Call: (?:un)?seat_agent\(/.test(postData);
                const rosterTurn = (calls: Array<{ name: string; agent: string }>, opening: string, summary: string) => {
                    parts = rosterToolStepDone
                        ? [{ text: summary }]
                        : [{ text: opening }, ...calls.map(({ name, agent }) => ({ functionCall: { name, args: { targetAgentId: agent } } }))];
                };
                if (actualRequest.includes('done for today') || actualRequest.includes('Clear the table') || actualRequest.includes('clear the table')) {
                    if (normalized.includes('unseat_agent') && normalized.includes('targetagentid')) {
                        // Extract all target agent IDs being unseated in this request history
                        const matches = [...normalized.matchAll(/targetagentid[^a-z0-9_-]+([a-z0-9_-]+)/g)];
                        for (const m of matches) {
                            state.unseated.add(m[1].toLowerCase());
                        }
                    }

                    const hasUnseatedLegal = state.unseated.has('legal') || hasUnseated('legal');
                    const hasUnseatedCreative = state.unseated.has('creative') || hasUnseated('creative');
                    const hasUnseatedVideo = state.unseated.has('video') || hasUnseated('video');
                    const hasUnseatedSocial = state.unseated.has('social') || hasUnseated('social');
                    const hasUnseatedPublicist = state.unseated.has('publicist') || hasUnseated('publicist');
                    const hasUnseatedBrand = state.unseated.has('brand') || hasUnseated('brand');
                    const hasUnseatedMusic = state.unseated.has('music') || hasUnseated('music');

                    parts = [{ text: "[Executor]: Excusing all remaining agents." }];
                    if (!hasUnseatedLegal) parts.push({ functionCall: { name: 'unseat_agent', args: { targetAgentId: 'legal' } } });
                    if (!hasUnseatedCreative) parts.push({ functionCall: { name: 'unseat_agent', args: { targetAgentId: 'creative' } } });
                    if (!hasUnseatedVideo) parts.push({ functionCall: { name: 'unseat_agent', args: { targetAgentId: 'video' } } });
                    if (!hasUnseatedSocial) parts.push({ functionCall: { name: 'unseat_agent', args: { targetAgentId: 'social' } } });
                    if (!hasUnseatedPublicist) parts.push({ functionCall: { name: 'unseat_agent', args: { targetAgentId: 'publicist' } } });
                    if (!hasUnseatedBrand) parts.push({ functionCall: { name: 'unseat_agent', args: { targetAgentId: 'brand' } } });
                    if (!hasUnseatedMusic) parts.push({ functionCall: { name: 'unseat_agent', args: { targetAgentId: 'music' } } });

                    if (parts.length === 1) {
                        parts = [{ text: "Cleared the boardroom table! Excellent session today." }];
                    }
                } else if (actualRequest.includes('artistic vibe') || actualRequest.includes('Brand and Music') || actualRequest.includes('align on')) {
                    // Turn 8: Seating Brand and Music

                    rosterTurn(
                        [{ name: 'seat_agent', agent: 'brand' }, { name: 'seat_agent', agent: 'music' }],
                        "[Executor]: Summoning Brand and Music Directors to align on the artistic vibe.",
                        "[Brand Agent]: I recommend a sleek, dark-mode visual theme with vibrant accent highlights. [Music Director]: Pinned to the 'Neon Phantom' vibe. We'll use custom synth bass hooks.",
                    );
                } else if (actualRequest.includes('social copy') || actualRequest.includes('Social and Publicist') || actualRequest.includes('press release')) {
                    // Turn 7: Seating Social and Publicist

                    rosterTurn(
                        [{ name: 'seat_agent', agent: 'social' }, { name: 'seat_agent', agent: 'publicist' }],
                        "[Executor]: Summoning Social and Publicist agents to outline copy and press releases.",
                        "[Social Agent]: I have drafted 3 Instagram caption templates with trending music hashtags. [Publicist Agent]: Press release draft is finalized for standard distribution outlets.",
                    );
                } else if (actualRequest.includes('marketing visual') || actualRequest.includes('Creative and Video') || actualRequest.includes('visual for this campaign')) {
                    // Turn 6: Seating Creative and Video

                    rosterTurn(
                        [{ name: 'seat_agent', agent: 'creative' }, { name: 'seat_agent', agent: 'video' }],
                        "[Executor]: Summoning Creative Director and Video Agent to design marketing visuals.",
                        "[Creative Director]: The design mockup utilizes neon glassmorphism backgrounds. [Video Agent]: Generating a 5-second dynamic teaser matching the aesthetic.",
                    );
                } else if (actualRequest.includes('split sheet') || actualRequest.includes('templates are we using')) {
                    // Turn 5: Ask Legal about licensing templates and split sheet agreements
                    parts = [
                        { text: "[Executor]: Directing the templates inquiry to our Legal department." }
                    ];
                } else if (actualRequest.includes('good to go') || actualRequest.includes('excused') || actualRequest.includes('thank you')) {
                    // Turn 4: Unseating Marketing and Finance

                    rosterTurn(
                        [{ name: 'unseat_agent', agent: 'marketing' }, { name: 'unseat_agent', agent: 'finance' }],
                        "[Executor]: Marketing and Finance, thank you for the budget details. You are excused.",
                        "Marketing and Finance have successfully left the Boardroom table.",
                    );
                } else if (actualRequest.includes('check the agreements') || actualRequest.includes('Legal') || actualRequest.includes('legal')) {
                    // Turn 3: Summoning Legal
                    const hasSeatedLegal = postData.includes('seated the legal agent');

                    if (!hasSeatedLegal) {
                        parts = [
                            { text: "[Executor]: Bringing Legal into the discussion to review the campaign split sheet agreements." },
                            { functionCall: { name: 'seat_agent', args: { targetAgentId: 'legal' } } }
                        ];
                    } else {
                        parts = [
                            { text: "[Legal Dept.]: I have reviewed the visual licensing templates. Everything aligns with our standard terms. The NDA is drafted and ready for review." }
                        ];
                    }
                } else if (actualRequest.includes('How much should we spend') || actualRequest.includes('spend on this campaign')) {
                    // Turn 2: Marketing and Finance both respond to budget question
                    parts = [
                        { text: "[Marketing Dept.]: We propose a $5,000 budget targeting TikTok ads and playlist pitching to support the upcoming release." },
                        { text: "[Finance Dept.]: A $5,000 marketing expense fits within our seasonal cash flow limits. However, we should secure contract splits first." }
                    ];
                } else {
                    // Turn 1: Seating Marketing and Finance (Initial prompt)
                    const hasSeatedMarketing = postData.includes('seated the marketing agent');
                    const hasSeatedFinance = postData.includes('seated the finance agent');
                    console.log(`[E2E:MockAI] Turn 1 Evaluated Seated States: hasSeatedMarketing=${hasSeatedMarketing}, hasSeatedFinance=${hasSeatedFinance}`);

                    rosterTurn(
                        [{ name: 'seat_agent', agent: 'marketing' }, { name: 'seat_agent', agent: 'finance' }],
                        "[Executor]: Hello! I will seat Marketing and Finance at the table immediately to begin our campaign strategy session.",
                        "Marketing and Finance are both seated at the table. Ready to discuss the campaign budget!",
                    );
                }
            }

            const responseObj = {
                candidates: [
                    {
                        content: {
                            role: 'model',
                            parts: parts
                        },
                        finishReason: 'STOP'
                    }
                ]
            };

            // The studio's agent endpoint is `generateContentStream` (Cloud Functions);
            // Google's is `streamGenerateContent`. Both must end with the settlement marker.
            const isSSE = /streamGenerateContent|generateContentStream/.test(route.request().url());

            if (isSSE) {
                await route.fulfill({
                    status: 200,
                    headers: {
                        'Access-Control-Allow-Origin': '*',
                        'Access-Control-Allow-Headers': '*',
                        'Content-Type': 'text/event-stream',
                        'Cache-Control': 'no-cache',
                        'Connection': 'keep-alive'
                    },
                    body: aiStreamBody(responseObj)
                });
            } else {
                await route.fulfill({
                    status: 200,
                    headers: {
                        'Access-Control-Allow-Origin': '*',
                        'Access-Control-Allow-Headers': '*',
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify(responseObj)
                });
            }
        }
    );
}

export const SCENARIO_SCREENSHOT_DIR = join(process.cwd(), 'scratch');

export type BoardroomScenario = {
    /** Sends a prompt and waits until the turn has finished (processing idle for 3 s). */
    submitTurn(promptText: string): Promise<void>;
    activeAgents(): Promise<string[]>;
    history(): Promise<Array<{ text?: string; agentId?: string; role?: string; isStreaming?: boolean }>>;
};

/**
 * Opens the studio in Boardroom mode with the AI mock installed and `seated`
 * departments at the table (through `addActiveAgent`, the action the seat_agent
 * tool uses), so a test can start from the roster earlier turns would leave.
 */
export async function openBoardroomScenario(page: Page, seated: string[] = []): Promise<BoardroomScenario> {
    await page.setViewportSize({ width: 1280, height: 800 });
    const state: MockState = { activePrompt: '', unseated: new Set() };
    await installBoardroomAiMock(page, state);
    // Open Boardroom local or custom origin
    const rawUrl = process.env.PLAYWRIGHT_BASE_URL || "http://localhost:4242";
    const origin = rawUrl.endsWith('/') ? rawUrl.slice(0, -1) : rawUrl;
    console.log(`[E2E:Scenario] Navigating to studio origin: ${origin}...`);
    await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 30000 });

    // Set local storage items on the production origin to bypass onboarding and tours completely
    console.log('[E2E:Scenario] Injecting E2E localStorage bypasses to production origin...');
    await page.evaluate(() => {
        try {
            localStorage.setItem("FIREBASE_E2E_MOCK", "1");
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
            localStorage.setItem("E2E_DISTRIBUTOR_CONNECTIONS", JSON.stringify([
                { distributorId: "distrokid", isConnected: false, features: { canConnect: false, canCreateRelease: true, canUpdateRelease: false, canTakedown: false, canFetchEarnings: true, canFetchAnalytics: false } },
                { distributorId: "tunecore", isConnected: false, features: { canConnect: false, canCreateRelease: true, canUpdateRelease: false, canTakedown: false, canFetchEarnings: true, canFetchAnalytics: false } },
                { distributorId: "cdbaby", isConnected: false, features: { canConnect: false, canCreateRelease: true, canUpdateRelease: false, canTakedown: false, canFetchEarnings: true, canFetchAnalytics: false } },
                { distributorId: "symphonic", isConnected: false, features: { canConnect: true, canCreateRelease: true, canUpdateRelease: false, canTakedown: false, canFetchEarnings: true, canFetchAnalytics: false } },
            ]));
        } catch (e) {
            console.error('Failed to set localStorage on production origin:', e);
        }
    });

    // Reload to apply localStorage bypasses
    console.log('[E2E:Scenario] Reloading page to boot with localStorage mock context...');
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });

    // Force transition to Boardroom mode
    console.log('[E2E:Scenario] Programmatically changing conversation mode to Boardroom...');
    await page.waitForFunction(() => window.useStore !== undefined, { timeout: 15000 });
    await page.evaluate(() => {
        window.useStore.getState().setConversationMode('boardroom');
    });
    await expect(page.locator('[data-testid="boardroom-module"]')).toBeVisible({ timeout: 15000 });

    if (seated.length > 0) {
        await page.evaluate((ids) => {
            const store = window.useStore.getState();
            ids.forEach(id => store.addActiveAgent(id));
        }, seated);
        await expect.poll(() => page.evaluate(() => window.useStore.getState().activeAgents)).toEqual(expect.arrayContaining(seated));
    }

    // Helper to sweep popovers and active body pointer blocks
    const cleanOverlays = async () => {
        console.log('[E2E:Scenario] Sweeping Driver.js overlays and resetting pointerEvents...');
            await page.evaluate(() => {
                if ((window as any).driverObj) {
                    try {
                        (window as any).driverObj.destroy();
                    } catch (e) {
                        void e;
                    }
                }
            document.body.classList.remove('driver-active', 'driver-fade');
            document.body.style.pointerEvents = 'auto';
            document.querySelectorAll('.driver-overlay, .driver-popover, .driver-overlay-animated').forEach(el => el.remove());
        });
        await page.waitForTimeout(500);
    };

    // Sweep initial overlays
    await cleanOverlays();

    // ----------------------------------------------------
    // HELPER: Synchronized multi-turn message submission
    // ----------------------------------------------------
    const submitTurn = async (promptText: string) => {
        state.activePrompt = promptText;
        console.log(`[E2E:Scenario] Submitting prompt: "${promptText}"`);
        await cleanOverlays();
        await page.fill('[data-testid="main-prompt-input"]', promptText);
        await page.locator('[data-testid="main-prompt-input"]').press('Enter');

        // Wait 1.5 seconds for the processing state to initialize and start E2E mock loop
        await page.waitForTimeout(1500);

        // A Boardroom turn runs in phases (conductor, admission, then each seated
        // agent), so isAgentProcessing can dip to false between phases. Treat the turn
        // as finished only once processing has stayed false for a settle window.
        await page.evaluate(() => { (window as any).__idleSince = undefined; });
        await page.waitForFunction(() => {
            const w = window as any;
            if (!w.useStore || w.useStore.getState().isAgentProcessing !== false) {
                w.__idleSince = undefined;
                return false;
            }
            w.__idleSince ??= Date.now();
            return Date.now() - w.__idleSince >= 3000;
        }, undefined, { timeout: 45000, polling: 250 });
        console.log(`[E2E:Scenario] Prompt processing completed for: "${promptText}"`);
    };

    return {
        submitTurn,
        activeAgents: () => page.evaluate(() => window.useStore.getState().activeAgents),
        history: () => page.evaluate(() => window.useStore.getState().agentHistory || []),
    };
}
