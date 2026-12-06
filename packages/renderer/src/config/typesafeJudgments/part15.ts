// Part 15 of 16 of typesafeJudgments.ts, split by scripts/codemods/split-module.mjs.
// Import it through typesafeJudgments, not directly.
import { runBudgetedSemanticCall, SemanticCallCheckpointError, type SemanticCallAdmission } from '@/services/agent/governance/SemanticCallBudget';
import { httpsCallable, getFunctions } from 'firebase/functions';
import { logger } from '@/utils/logger';
import type { AdAspectShape } from '@indii/video-compiler';
import { boundedConfidenceValue, invokeTypesafeJudge, judgmentsAvailable, noteJudgmentFailure, whitelistedChoice } from '@/config/typesafeJudgments/part01';
import type { CandidateAdditiveItem } from '@/config/typesafeJudgments/part14';

export function rankAdditivesDeterministically(
    prompt: string,
    candidates: readonly CandidateAdditiveItem[],
): CandidateAdditiveItem[] {
    const p = prompt.toLowerCase();
    return [...candidates].sort((a, b) => {
        // Boost if already partially matches prompt theme
        const aCatMatch = a.category && p.includes(a.category.toLowerCase()) ? 2 : 0;
        const bCatMatch = b.category && p.includes(b.category.toLowerCase()) ? 2 : 0;
        const aCount = (a.count || 0) + aCatMatch;
        const bCount = (b.count || 0) + bCatMatch;
        return bCount - aCount;
    });
}

export const PROMPT_ADDITIVE_MIN_CONFIDENCE = 0.65;

export async function judgeCreativePromptAdditiveSuggestions(
    prompt: string,
    candidates: readonly CandidateAdditiveItem[],
): Promise<CandidateAdditiveItem[]> {
    const baseline = rankAdditivesDeterministically(prompt, candidates);
    if (baseline.length === 0) return [];
    if (!prompt.trim() || !judgmentsAvailable("judgeCreativePromptAdditiveSuggestions") || candidates.length < 2) {
        return baseline;
    }

    try {
        const topCandidates = baseline.slice(0, 8);
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(getFunctions(), 'typesafeJudge');

        const criteria: Record<string, string> = {};
        topCandidates.forEach((c, idx) => {
            criteria[`cand_${idx}`] = `${c.tag} (${c.category || 'Modifier'})`;
        });
        criteria['none'] = 'None fit the active prompt well';

        const result = await judgeFn({
            state: {
                prompt: prompt.slice(0, 200),
                candidates: topCandidates.map(c => c.tag),
            },
            questions: {
                bestFit: {
                    type: 'choice' as const,
                    instructions:
                        'Which of these creative prompt additives best complements or enhances the mood, visual style, or lighting of the user prompt?',
                    criteria,
                },
            },
        });

        const answer = result.data?.answers?.bestFit;
        if (!answer || typeof answer !== 'object' || Array.isArray(answer)) return baseline;
        const value = answer as { type?: unknown; choice?: unknown; confidence?: unknown };
        if (value.type !== 'choice' || typeof value.confidence !== 'number' || !Number.isFinite(value.confidence) ||
            value.confidence < PROMPT_ADDITIVE_MIN_CONFIDENCE || value.confidence > 1) return baseline;

        // Exact offered ID membership: parsing numeric prefixes accepted names
        // the provider was never offered (for example cand_1junk or cand_01).
        const chosenIndex = topCandidates.findIndex((_, index) => value.choice === `cand_${index}`);
        if (chosenIndex >= 0) {
            // Promotion is a permutation of the full baseline, including entries
            // outside the bounded provider shortlist and duplicate references.
            return [baseline[chosenIndex]!, ...baseline.filter((_, index) => index !== chosenIndex)];
        }

        return baseline;
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'prompt additive suggestion judgment', "judgeCreativePromptAdditiveSuggestions");
        return baseline;
    }
}

// ---------------------------------------------------------------------------
// Boardroom Multi-View Workspace Judgments (TypeSafe Jev System One)
// ---------------------------------------------------------------------------

export type BoardroomWebpageCategory =
    | 'dsp'
    | 'pro_rights'
    | 'legal_compliance'
    | 'marketing_social'
    | 'press_pr'
    | 'distribution'
    | 'general_research';

export type BoardroomDepartment =
    | 'marketing'
    | 'finance'
    | 'legal'
    | 'distribution'
    | 'publishing'
    | 'creative'
    | 'social';

export interface BoardroomWebpageSemantics {
    category: BoardroomWebpageCategory;
    categoryLabel: string;
    recommendedDepartment: BoardroomDepartment;
    relevanceScore: number;
    source: 'jev' | 'deterministic';
}

const BOARDROOM_CATEGORY_LABELS: Record<BoardroomWebpageCategory, string> = {
    dsp: 'Streaming Platform (DSP)',
    pro_rights: 'PRO & Mechanical Rights',
    legal_compliance: 'Legal & Copyright',
    marketing_social: 'Marketing & Social',
    press_pr: 'Press & Editorial',
    distribution: 'Music Distribution',
    general_research: 'General Web Research',
};

export function heuristicBoardroomWebpageSemantics(
    url: string,
    title?: string,
    _snippet?: string
): BoardroomWebpageSemantics {
    const raw = `${url} ${title || ''}`.toLowerCase();

    // DSPs
    if (/(spotify\.com|apple\.com\/music|tidal\.com|amazon\.com\/music|deezer\.com|pandora\.com|audiomack\.com)/.test(raw)) {
        return {
            category: 'dsp',
            categoryLabel: BOARDROOM_CATEGORY_LABELS.dsp,
            recommendedDepartment: 'distribution',
            relevanceScore: 0.95,
            source: 'deterministic',
        };
    }

    // PROs & Mechanical Rights
    if (/(ascap\.com|bmi\.com|themlc\.com|soundexchange\.com|sesac\.com|songtrust\.com|prsformusic\.com|socan\.com)/.test(raw)) {
        return {
            category: 'pro_rights',
            categoryLabel: BOARDROOM_CATEGORY_LABELS.pro_rights,
            recommendedDepartment: 'publishing',
            relevanceScore: 0.95,
            source: 'deterministic',
        };
    }

    // Legal & Copyright
    if (/(copyright\.gov|uspto\.gov|wipo\.int|law\.|contract|split(\s|_|-)?sheet|trademark|licensing(\s|_|-)?agreement)/.test(raw)) {
        return {
            category: 'legal_compliance',
            categoryLabel: BOARDROOM_CATEGORY_LABELS.legal_compliance,
            recommendedDepartment: 'legal',
            relevanceScore: 0.9,
            source: 'deterministic',
        };
    }

    // Marketing & Social
    if (/(instagram\.com|tiktok\.com|youtube\.com|meta\.com|ads\.twitter\.com|x\.com|facebook\.com)/.test(raw)) {
        return {
            category: 'marketing_social',
            categoryLabel: BOARDROOM_CATEGORY_LABELS.marketing_social,
            recommendedDepartment: 'social',
            relevanceScore: 0.85,
            source: 'deterministic',
        };
    }

    // Press & PR
    if (/(pitchfork\.com|rollingstone\.com|billboard\.com|stereogum\.com|complex\.com|thefader\.com|variety\.com|spin\.com)/.test(raw)) {
        return {
            category: 'press_pr',
            categoryLabel: BOARDROOM_CATEGORY_LABELS.press_pr,
            recommendedDepartment: 'marketing',
            relevanceScore: 0.85,
            source: 'deterministic',
        };
    }

    // Music Distribution
    if (/(distrokid\.com|tunecore\.com|cdbaby\.com|symphonic\.com|awal\.com|ditto\.com|unitedmasters\.com)/.test(raw)) {
        return {
            category: 'distribution',
            categoryLabel: BOARDROOM_CATEGORY_LABELS.distribution,
            recommendedDepartment: 'distribution',
            relevanceScore: 0.95,
            source: 'deterministic',
        };
    }

    return {
        category: 'general_research',
        categoryLabel: BOARDROOM_CATEGORY_LABELS.general_research,
        recommendedDepartment: 'marketing',
        relevanceScore: 0.6,
        source: 'deterministic',
    };
}

export async function judgeBoardroomWebpageSemantics(
    url: string,
    title?: string,
    snippet?: string
): Promise<BoardroomWebpageSemantics> {
    const fallback = heuristicBoardroomWebpageSemantics(url, title, snippet);
    if (!judgmentsAvailable("judgeBoardroomWebpageSemantics")) {
        return fallback;
    }

    try {
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(getFunctions(), 'typesafeJudge');

        const result = await judgeFn({
            state: {
                url: url.slice(0, 300),
                title: (title || '').slice(0, 200),
                snippet: (snippet || '').slice(0, 800),
            },
            questions: {
                industry_category: {
                    type: 'choice' as const,
                    instructions:
                        'Classify this webpage into the primary music business category it belongs to.',
                    criteria: {
                        dsp: 'Streaming service or digital music store (Spotify, Apple Music, Tidal, etc.)',
                        pro_rights: 'Performance Rights Org, mechanical rights, or royalty society (ASCAP, BMI, The MLC, SoundExchange)',
                        legal_compliance: 'Copyright office, legal contracts, split sheets, or intellectual property governance',
                        marketing_social: 'Social media, creator channel, ad manager, or fan engagement platform',
                        press_pr: 'Music journalism, editorial blog, press release, or review magazine',
                        distribution: 'Music aggregator or distributor (DistroKid, TuneCore, CD Baby, Symphonic)',
                        general_research: 'General website, documentation, or uncategorized resource',
                    },
                },
                recommended_department: {
                    type: 'choice' as const,
                    instructions:
                        'Which indii boardroom executive department head is best suited to own and act on this web resource?',
                    criteria: {
                        distribution: 'Distribution & DSP Relations (releases, store deliveries, streaming metadata)',
                        publishing: 'Publishing & Rights (songwriting splits, PRO registrations, mechanicals)',
                        legal: 'Legal & Compliance (contracts, copyrights, clearances, split sheets)',
                        marketing: 'Marketing & Campaigns (ad campaigns, press, playlist pitching)',
                        social: 'Social & Fan Growth (content, TikTok, Instagram, engagement)',
                        finance: 'Finance & Royalties (accounting, tax, payout reconciliations)',
                        creative: 'Creative & Visuals (artwork, video, aesthetic direction)',
                    },
                },
                relevance: {
                    type: 'score' as const,
                    instructions:
                        'On a scale from 0.0 to 1.0, how relevant is this webpage to an independent artist or music business founder?',
                    criteria: [
                        'The webpage has no useful connection to an independent artist or music business founder.',
                        'The webpage directly supports an independent artist or music business founder in their work.',
                    ],
                },
            },
        });

        const answers = result.data?.answers;
        const categoryAns = answers?.industry_category;
        const categoryChoice = (typeof categoryAns === 'string' ? categoryAns : (categoryAns as { choice?: unknown } | null)?.choice) as BoardroomWebpageCategory;

        const deptAns = answers?.recommended_department;
        const deptChoice = (typeof deptAns === 'string' ? deptAns : (deptAns as { choice?: unknown } | null)?.choice) as BoardroomDepartment;

        const rawRelevance = answers?.relevance;
        const relevanceValue = typeof rawRelevance === 'number' ? rawRelevance
            : typeof rawRelevance === 'object' && rawRelevance !== null && 'score' in rawRelevance
                ? (rawRelevance as { score?: unknown }).score : undefined;
        const relevanceScore = typeof relevanceValue === 'number' && Number.isFinite(relevanceValue)
            ? Math.max(0, Math.min(1, relevanceValue)) : fallback.relevanceScore;

        const validCategories: BoardroomWebpageCategory[] = [
            'dsp', 'pro_rights', 'legal_compliance', 'marketing_social', 'press_pr', 'distribution', 'general_research'
        ];
        const validDepts: BoardroomDepartment[] = [
            'marketing', 'finance', 'legal', 'distribution', 'publishing', 'creative', 'social'
        ];

        // Treat the response as one judgment: partial or malformed answers must
        // not be presented as a wholly Jev-derived classification.
        if (!validCategories.includes(categoryChoice) || !validDepts.includes(deptChoice) ||
            typeof relevanceValue !== 'number' || !Number.isFinite(relevanceValue) || relevanceValue < 0 || relevanceValue > 1) {
            return fallback;
        }
        const finalCategory = categoryChoice;
        const finalDept = deptChoice;

        return {
            category: finalCategory,
            categoryLabel: BOARDROOM_CATEGORY_LABELS[finalCategory],
            recommendedDepartment: finalDept,
            relevanceScore,
            source: 'jev',
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'boardroom webpage semantics judgment', "judgeBoardroomWebpageSemantics");
        return fallback;
    }
}

export interface BoardroomWorkspaceRecommendation {
    recommendedTab: 'browser' | 'module' | 'workbench' | 'agent-feed';
    recommendedModule?: 'creative' | 'publishing' | 'finance' | 'legal' | 'marketing' | 'social' | 'distribution';
    confidence: number;
    reasoningHint: string;
    source: 'jev' | 'deterministic';
}

export function heuristicBoardroomWorkspaceRecommendation(
    messages: { role: string; text?: string }[]
): BoardroomWorkspaceRecommendation {
    const combined = messages
        .slice(-5)
        .map(m => m.text || '')
        .join(' ')
        .toLowerCase();

    if (/(split(\s|_|-)?sheet|contract|clearance|copyright|agreement|assignment|terms)/.test(combined)) {
        return {
            recommendedTab: 'workbench',
            recommendedModule: 'legal',
            confidence: 0.9,
            reasoningHint: 'Active discussion on contracts & split sheets detected.',
            source: 'deterministic',
        };
    }

    if (/(cover(\s|_|-)?art|visual|artwork|video|teaser|font|render|3d|canvas|animation)/.test(combined)) {
        return {
            recommendedTab: 'module',
            recommendedModule: 'creative',
            confidence: 0.88,
            reasoningHint: 'Visual & creative production discussion detected.',
            source: 'deterministic',
        };
    }

    if (/(budget|invoice|royalt|expense|payout|accounting|tax|revenue|financial)/.test(combined)) {
        return {
            recommendedTab: 'module',
            recommendedModule: 'finance',
            confidence: 0.88,
            reasoningHint: 'Financial, royalty or budget discussion detected.',
            source: 'deterministic',
        };
    }

    if (/(spotify|apple music|playlist|isrc|upc|ddex|distribute|release date)/.test(combined)) {
        return {
            recommendedTab: 'module',
            recommendedModule: 'distribution',
            confidence: 0.85,
            reasoningHint: 'Release distribution or DSP delivery discussion detected.',
            source: 'deterministic',
        };
    }

    if (/(browse|url|website|webpage|search|article|link)/.test(combined)) {
        return {
            recommendedTab: 'browser',
            confidence: 0.8,
            reasoningHint: 'Web research or link referenced in conversation.',
            source: 'deterministic',
        };
    }

    if (/(kill switch|worker|telemetry|active agent|subagent|daemon|running task)/.test(combined)) {
        return {
            recommendedTab: 'agent-feed',
            confidence: 0.8,
            reasoningHint: 'Agent execution or background task monitoring detected.',
            source: 'deterministic',
        };
    }

    return {
        recommendedTab: 'browser',
        confidence: 0.6,
        reasoningHint: 'Default workspace reference.',
        source: 'deterministic',
    };
}

export async function judgeBoardroomWorkspaceRecommendation(
    messages: { role: string; text?: string }[]
): Promise<BoardroomWorkspaceRecommendation> {
    const fallback = heuristicBoardroomWorkspaceRecommendation(messages);
    if (!judgmentsAvailable("judgeBoardroomWorkspaceRecommendation") || messages.length === 0) {
        return fallback;
    }

    try {
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(getFunctions(), 'typesafeJudge');

        const recentSummary = messages
            .slice(-4)
            .map(m => `${m.role.toUpperCase()}: ${(m.text || '').slice(0, 150)}`)
            .join('\n');

        const result = await judgeFn({
            state: { conversation: recentSummary },
            questions: {
                recommended_tab: {
                    type: 'choice' as const,
                    instructions:
                        'Based on what the boardroom team is currently discussing, which workspace tool should be actively open?',
                    criteria: {
                        workbench: 'Inspecting documents, split sheets, Markdown artifacts, or generated media assets',
                        module: 'Previewing or interacting with an indii studio department module (Creative, Finance, Legal, etc.)',
                        browser: 'Researching live music industry websites, DSP portals, or documentation',
                        'agent-feed': 'Monitoring live autonomous agent browser feeds, tasks, or graph executions',
                    },
                },
                recommended_module: {
                    type: 'choice' as const,
                    instructions:
                        'If an in-place studio module preview is recommended or helpful, which department module is most relevant?',
                    criteria: {
                        creative: 'Album artwork, video editing, canvas designs, visual styling',
                        publishing: 'Songwriting splits, mechanical royalties, PRO registrations',
                        finance: 'Budgets, financial analytics, expenses, streaming revenue',
                        legal: 'Contracts, split sheets, copyright governance, rights clearances',
                        marketing: 'Advertising campaigns, press pitching, release rollout',
                        social: 'TikTok/Instagram content, community engagement',
                        distribution: 'DSP deliveries, metadata verification, release packaging',
                    },
                },
            },
        });

        const validTabs: BoardroomWorkspaceRecommendation['recommendedTab'][] = ['browser', 'module', 'workbench', 'agent-feed'];
        const validMods: NonNullable<BoardroomWorkspaceRecommendation['recommendedModule']>[] = [
            'creative', 'publishing', 'finance', 'legal', 'marketing', 'social', 'distribution'
        ];

        const tabAns = result.data?.answers?.recommended_tab;
        const tabChoice = whitelistedChoice(tabAns, validTabs);
        const tabConf = boundedConfidenceValue(tabAns);

        const modAns = result.data?.answers?.recommended_module;
        const modChoice = whitelistedChoice(modAns, validMods);
        const modConf = boundedConfidenceValue(modAns);

        if (tabChoice === null || (tabConf !== null && tabConf < 0.5)) {
            return fallback;
        }
        const useMod = modChoice !== null && (modConf === null || modConf >= 0.5);
        const resolvedConfidence = tabConf !== null && modConf !== null && useMod
            ? Math.min(tabConf, modConf)
            : (tabConf ?? modConf ?? 0.95);

        return {
            recommendedTab: tabChoice,
            recommendedModule: useMod ? modChoice : fallback.recommendedModule,
            confidence: resolvedConfidence,
            reasoningHint: 'Recommended by TypeSafe Jev System One.',
            source: 'jev',
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'boardroom workspace recommendation judgment', "judgeBoardroomWorkspaceRecommendation");
        return fallback;
    }
}

export type MobileRemoteTabChoice = 'home' | 'studio' | 'stream' | 'encounters' | 'road' | 'settings';
export type MobileRemoteDepartmentChoice = 'generalist' | 'creative' | 'finance' | 'legal' | 'distribution' | 'road' | 'marketing';
export type RoadPlacesActionChoice = 'gas' | 'food' | 'restroom' | 'lodging' | 'emergency';

export interface MobileRemoteIntentInput {
    tab: 'capture' | 'studio' | 'vault' | 'feed' | 'road' | 'settings';
    text: string;
    desktopModule?: string | null;
    attachmentType?: string | null;
}

export interface MobileRemoteIntentJudgment {
    recommendedTab: MobileRemoteTabChoice;
    recommendedDepartment: MobileRemoteDepartmentChoice;
    roadPlacesAction?: RoadPlacesActionChoice;
    actionLabel: string;
    hint: string;
    source: 'jev' | 'deterministic';
}

export function heuristicMobileRemoteIntent(input: MobileRemoteIntentInput): MobileRemoteIntentJudgment {
    const combined = `${input.text || ''} ${input.desktopModule || ''} ${input.attachmentType || ''}`.toLowerCase();

    if (input.tab === 'road' || /\b(gas|fuel|bathroom|restroom|toilet|eat|food|dinner|lunch|breakfast|coffee|hotel|motel|lodging|hospital|police|emergency|ambulance|911|mileage|reroute|traffic|stay tonight)\b/.test(combined)) {
        if (/\b(hospital|police|emergency|ambulance|911)\b/.test(combined)) {
            return { recommendedTab: 'road', recommendedDepartment: 'road', roadPlacesAction: 'emergency', actionLabel: 'Find Emergency Help', hint: 'Urgent safety request — opening nearby emergency services.', source: 'deterministic' };
        }
        if (/\b(gas|fuel|petrol|ev charger)\b/.test(combined)) {
            return { recommendedTab: 'road', recommendedDepartment: 'road', roadPlacesAction: 'gas', actionLabel: 'Find Gas Nearby', hint: 'Fuel stop needed — querying nearby stations via Places.', source: 'deterministic' };
        }
        if (/\b(restroom|bathroom|toilet)\b/.test(combined)) {
            return { recommendedTab: 'road', recommendedDepartment: 'road', roadPlacesAction: 'restroom', actionLabel: 'Find Restroom', hint: 'Quick stop needed — checking nearest open restrooms.', source: 'deterministic' };
        }
        if (/\b(hotel|motel|lodging|sleep|stay tonight)\b/.test(combined)) {
            return { recommendedTab: 'road', recommendedDepartment: 'road', roadPlacesAction: 'lodging', actionLabel: 'Find Lodging', hint: 'Overnight stop detected — searching nearby hotels.', source: 'deterministic' };
        }
        if (/\b(food|eat|restaurant|dinner|lunch|breakfast|coffee)\b/.test(combined)) {
            return { recommendedTab: 'road', recommendedDepartment: 'road', roadPlacesAction: 'food', actionLabel: 'Find Food Nearby', hint: 'Meal stop detected — finding open restaurants nearby.', source: 'deterministic' };
        }
        return { recommendedTab: 'road', recommendedDepartment: 'road', actionLabel: 'Open Road Controls', hint: 'Touring or route activity fits the Road tab.', source: 'deterministic' };
    }

    if (/\b(receipts?|expenses?|invoices?|budgets?|royalt(?:y|ies)|tax(?:es)?|payouts?)\b/.test(combined)) {
        return {
            recommendedTab: 'studio',
            recommendedDepartment: 'finance',
            actionLabel: 'Route to Finance',
            hint: 'Financial item — Finance can categorize and log it.',
            source: 'deterministic',
        };
    }

    if (/\b(split(?:\s|_|-)?sheets?|contracts?|agreements?|copyrights?|clearances?|trademarks?|pro|ascap|bmi)\b/.test(combined)) {
        return {
            recommendedTab: 'studio',
            recommendedDepartment: 'legal',
            actionLabel: 'Review with Legal',
            hint: 'Rights or agreement detected — Legal can verify terms.',
            source: 'deterministic',
        };
    }

    if (/\b(flyers?|cover(?:\s|_|-)?art|artwork|posters?|visuals?|videos?|clips?|selfies?|photos?)\b/.test(combined)) {
        return {
            recommendedTab: 'studio',
            recommendedDepartment: 'creative',
            actionLabel: 'Open Creative Studio',
            hint: 'Visual production item — Creative can turn this into assets.',
            source: 'deterministic',
        };
    }

    if (/\b(tracks?|mix(?:es)?|masters?|wav|mp3|stems?|vaults?|albums?|singles?|isrc|releases?)\b/.test(combined) && input.tab !== 'vault') {
        return {
            recommendedTab: 'stream',
            recommendedDepartment: 'distribution',
            actionLabel: 'Open Cloud Vault',
            hint: 'Audio/release context fits the Cloud Vault & Distribution.',
            source: 'deterministic',
        };
    }

    if (input.tab === 'vault') {
        return {
            recommendedTab: 'studio',
            recommendedDepartment: 'creative',
            actionLabel: 'Prep Release in Studio',
            hint: 'Ready to generate cover art, credits, or release tasks from this track.',
            source: 'deterministic',
        };
    }

    if (input.tab === 'feed') {
        return {
            recommendedTab: 'studio',
            recommendedDepartment: 'generalist',
            actionLabel: 'Act on Feed Item',
            hint: 'Follow up with your Desktop studio agents from this field log.',
            source: 'deterministic',
        };
    }

    if (input.tab === 'settings') {
        if (/sleeping/.test(combined)) {
            return {
                recommendedTab: 'settings',
                recommendedDepartment: 'generalist',
                actionLabel: 'Wake Studio First',
                hint: 'Wake INDII before dispatching desktop-only computer actions.',
                source: 'deterministic',
            };
        }
        return {
            recommendedTab: 'home',
            recommendedDepartment: 'generalist',
            actionLabel: 'Cloud Capture Ready',
            hint: 'Field Capture, Feed, and Vault stay synced even when Desktop rests.',
            source: 'deterministic',
        };
    }

    return {
        recommendedTab: 'studio',
        recommendedDepartment: 'generalist',
        actionLabel: 'Send to Studio',
        hint: 'Ask the Studio boardroom or department leads to process this.',
        source: 'deterministic',
    };
}

export async function judgeMobileRemoteIntent(
    input: MobileRemoteIntentInput,
    admission?: SemanticCallAdmission,
): Promise<MobileRemoteIntentJudgment> {
    const fallback = heuristicMobileRemoteIntent(input);
    const signalText = `${input.text || ''} ${input.desktopModule || ''} ${input.attachmentType || ''}`.trim();
    if (!judgmentsAvailable('judgeMobileRemoteIntent') || signalText.length < 3) {
        return fallback;
    }

    try {
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers?: Record<string, unknown>; usage?: unknown }
        >(getFunctions(), 'typesafeJudge');

        const request = {
            state: {
                activeTab: input.tab,
                text: input.text.slice(0, 400),
                desktopModule: input.desktopModule ?? null,
                attachmentType: input.attachmentType ?? null,
            },
            questions: {
                recommended_tab: {
                    type: 'choice' as const,
                    instructions: 'Which Mobile Remote tab should handle the user’s current activity or follow-up?',
                    criteria: {
                        home: 'Field Capture (voice memo, photo, receipt, contact scan)',
                        studio: 'Studio Work (flyers, actions, department agent chat)',
                        stream: 'Cloud Vault (tracks, audio stems, playback)',
                        encounters: 'Field Feed (reviewing captured contacts, memos, receipts)',
                        road: 'Road Mode (navigation, gas/food/lodging/emergency, tour mileage)',
                        settings: 'More / Settings (desktop sleep/wake, shortcuts, notifications)',
                    },
                },
                recommended_department: {
                    type: 'choice' as const,
                    instructions: 'Which indii department should handle this task?',
                    criteria: {
                        generalist: 'Conductor / cross-department routing',
                        creative: 'Artwork, flyers, video, visual design',
                        finance: 'Receipts, expenses, royalties, budgets, mileage',
                        legal: 'Contracts, split sheets, copyright, rights clearance',
                        distribution: 'DSP releases, tracks, ISRC/UPC packaging',
                        road: 'Touring logistics, stops, travel safety',
                        marketing: 'Campaigns, press, social promotion',
                    },
                },
            },
        };
        const invoke = async () => (await judgeFn(request)).data;

        const data = admission
            ? await runBudgetedSemanticCall(admission, request, invoke)
            : await invoke();
        if (!data || !data.answers || typeof data.answers !== 'object') {
            return fallback;
        }

        const validTabs: readonly MobileRemoteTabChoice[] = ['home', 'studio', 'stream', 'encounters', 'road', 'settings'];
        const validDepts: readonly MobileRemoteDepartmentChoice[] = ['generalist', 'creative', 'finance', 'legal', 'distribution', 'road', 'marketing'];

        const tabAns = data.answers.recommended_tab;
        const deptAns = data.answers.recommended_department;
        const tabChoice = whitelistedChoice(tabAns, validTabs);
        const deptChoice = whitelistedChoice(deptAns, validDepts);
        const tabConf = boundedConfidenceValue(tabAns);
        const deptConf = boundedConfidenceValue(deptAns);

        if (tabChoice === null || (tabConf !== null && tabConf < 0.5)) {
            return fallback;
        }

        const resolvedDept = deptChoice !== null && (deptConf === null || deptConf >= 0.5)
            ? deptChoice
            : fallback.recommendedDepartment;

        return {
            ...fallback,
            recommendedTab: tabChoice,
            recommendedDepartment: resolvedDept,
            source: 'jev',
        };
    } catch (err: unknown) {
        if (err instanceof SemanticCallCheckpointError) {
            logger.warn('[typesafeJudgments] Mobile remote judgment skipped because budget checkpoint failed.');
            return fallback;
        }
        noteJudgmentFailure(err, 'mobile remote intent judgment', 'judgeMobileRemoteIntent');
        return fallback;
    }
}

// ---------------------------------------------------------------------------
// Judgment: sync-licensing mood for an AI mood tag
// (consumer: services/licensing/SyncMetadataTaggingService.ts)
// A Choice always picks a mood, so each tag also gets a companion Noul asking
// whether any standard mood applies. Code decides:
//   applies >= YES -> the Choice; applies <= NO -> no mood;
//   between, error or unavailable -> null (caller keeps its deterministic map).
// Shadow run (live jev, 10 labeled tags): 10/10, no regressions vs baseline.
// ---------------------------------------------------------------------------

export const SYNC_MOODS = ['Cinematic', 'Upbeat', 'Energetic', 'Melancholic', 'Dark', 'Chill', 'Romantic', 'Triumphant'] as const;
export type SyncMoodJudgment = typeof SYNC_MOODS[number];

export const SYNC_MOOD_APPLIES_YES = 0.7;
export const SYNC_MOOD_APPLIES_NO = 0.3;
/** Two questions per tag; the typesafeJudge callable allows 20 per request. */
export const SYNC_MOOD_MAX_TAGS = 10;

export const SYNC_MOOD_APPLIES_QUESTION = {
    type: 'noul' as const,
    instructions: 'Does the mood tag `ai_mood_tag` express one of the moods in `standard_sync_moods`?',
    criteria: {
        true: 'The tag clearly conveys one of the listed moods, e.g. "happy" conveys Upbeat.',
        false: 'The tag describes a feeling, theme or sound none of the listed moods captures, e.g. a heartbreak theme or a noise texture.',
    },
};

export const SYNC_MOOD_CHOICE_CRITERIA: Record<SyncMoodJudgment, string> = Object.fromEntries(
    SYNC_MOODS.map((mood) => [mood, `The tag expresses a ${mood} mood.`]),
) as Record<SyncMoodJudgment, string>;

function syncMoodQuestions(tag: string): Record<string, unknown> {
    return {
        applies: {
            ...SYNC_MOOD_APPLIES_QUESTION,
            instructions: `Does the mood tag "${tag}" express one of the moods in \`standard_sync_moods\`?`,
        },
        mood: {
            type: 'choice' as const,
            instructions: {
                task: 'A music AI tagged a track with this mood string. Which standardized sync-licensing mood matches it best?',
                tag,
            },
            criteria: SYNC_MOOD_CHOICE_CRITERIA,
        },
    };
}

/**
 * Judge each AI mood tag. Returns one entry per input tag, in order:
 * an array of moods (possibly empty = "no mood applies") when Jev settled it,
 * or null when the caller should use its deterministic baseline for that tag.
 */
export async function judgeSyncMoods(tags: string[]): Promise<Array<SyncMoodJudgment[] | null>> {
    const cleaned = tags.map((t) => t.trim().slice(0, 120));
    const fallback = cleaned.map(() => null);
    if (cleaned.length === 0 || !judgmentsAvailable('judgeSyncMoods')) return fallback;
    const judged = cleaned.slice(0, SYNC_MOOD_MAX_TAGS);

    const questions: Record<string, unknown> = {};
    judged.forEach((tag, i) => {
        if (!tag) return;
        const q = syncMoodQuestions(tag);
        questions[`applies_${i}`] = q.applies;
        questions[`mood_${i}`] = q.mood;
    });
    if (Object.keys(questions).length === 0) return fallback;

    let answers: Record<string, unknown> | null;
    try {
        answers = await invokeTypesafeJudge({
            state: { standard_sync_moods: [...SYNC_MOODS] },
            questions,
        });
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'sync mood judgment', 'judgeSyncMoods');
        return fallback;
    }
    if (!answers) return fallback;

    return cleaned.map((tag, i) => {
        if (!tag || i >= SYNC_MOOD_MAX_TAGS) return null;
        const applies = answers[`applies_${i}`] as { noul?: unknown } | undefined;
        const mood = answers[`mood_${i}`] as { choice?: unknown } | undefined;
        const p = applies?.noul;
        if (typeof p !== 'number' || !Number.isFinite(p)) return null;
        if (p <= SYNC_MOOD_APPLIES_NO) return [];
        if (p < SYNC_MOOD_APPLIES_YES) return null;
        const choice = mood?.choice;
        return typeof choice === 'string' && (SYNC_MOODS as readonly string[]).includes(choice)
            ? [choice as SyncMoodJudgment]
            : null;
    });
}

// ---------------------------------------------------------------------------
// Judgment: Multi-Shape Ad Matrix Pre-Flight & Improvement (Jev System One)
// ---------------------------------------------------------------------------

export type AdMatrixRefinementAction =
    | 'none'
    | 'tighten_headline'
    | 'increase_safe_margin'
    | 'scale_down_font'
    | 'tighten_cta';

export interface AdMatrixCutState {
    variantId: string;
    shape: AdAspectShape;
    durationSeconds: 6 | 15 | 30;
    channelLabel: string;
    brandOrArtistName: string;
    hookHeadline: string;
    subHeadline?: string;
    ctaText: string;
    safeWidthPx: number;
    headlineFontSizePx: number;
    ctaFontSizePx: number;
    brandVibe?: string;
}
