import { Timestamp } from 'firebase/firestore';
import type { Node, Edge } from 'reactflow';
import { SocialStats } from '@/services/social/types';
import type { ArtistContext } from '@indii/shared';

// --- Shared Core Types (Moved from workflow/types.ts to avoid circular deps) ---

export interface SocialLinks {
    twitter?: string;
    instagram?: string;
    website?: string;
    spotify?: string;
    soundcloud?: string;
    bandcamp?: string;
    beatport?: string;
    pro?: string; // Performing Rights Org
    distributor?: string;
    youtube?: string;
    facebook?: string;
    tiktok?: string;
}

export interface ReleaseDetails {
    title: string;
    type: string; // Single, EP, Album
    artists: string;
    genre: string;
    mood: string;
    themes: string;
    lyrics: string;
    coverArtUrl?: string;
    releaseDate?: string;
    tracks?: Array<{ title: string; duration: string; collaborators?: string }>;
}

export interface BrandAsset {
    id?: string;
    url: string;
    /** Canonical Storage identity when the asset came from a protected generation pipeline. */
    storageUri?: string;
    description: string;
    category?: 'headshot' | 'bodyshot' | 'clothing' | 'environment' | 'logo' | 'other';
    tags?: string[];
    subject?: string; // e.g. "Dave", "The Band"
    /** Generation evidence is recorded when the asset is created, never inferred from its bytes later. */
    generationProvenance?: {
        provider: string;
        model: string;
        version?: string;
    };
}

export interface BrandKit {
    colors: string[];
    fonts: string;
    brandDescription: string;
    aestheticStyle?: string; // Visual aesthetic (e.g., "Cinematic", "Minimalist", "Retro 80s")
    negativePrompt: string;
    socials: SocialLinks;
    brandAssets: BrandAsset[];
    referenceImages: BrandAsset[];
    releaseDetails: ReleaseDetails;
    visualsAcknowledged?: boolean; // True if user confirmed they have no visual assets yet
    targetAudience?: string; // Target demographic for marketing
    visualIdentity?: string; // Brand visual style/vibe
    digitalAura?: string[]; // Array of visual vibe tags (e.g. ['Dreamlike', 'Luxury'])
    healthHistory?: Array<{
        id: string;
        date: string;
        type: string;
        score: number;
        content: string;
        issues: string[];
        suggestions: string[];
    }>;
}

// Node workflow types needed for SavedWorkflow
// We can use 'any' for now or import minimal types if we want to be strict,
// but to avoid circular deps with workflow/types.ts (which imports UserProfile),
// we should keep SavedWorkflow generically typed here or move Node types to a third generic file.
// For now, let's keep SavedWorkflow definition simple here or just interface it.

export interface SavedWorkflow {
    id: string;
    name: string;
    description: string;
    /** ReactFlow node objects — typed to avoid circular dep with workflow/types.ts */
    nodes: Node[];
    edges: Edge[];
    viewport: { x: number; y: number; zoom: number };
    createdAt: string;
    updatedAt: string;
}

export type KnowledgeDocumentIndexingStatus = 'pending' | 'indexing' | 'ready' | 'error';

export interface KnowledgeDocument {
    id: string;
    name: string;
    content: string;
    type: string;
    tags?: string[];
    entities?: string[];
    embeddingId?: string;
    indexingStatus: KnowledgeDocumentIndexingStatus;
    createdAt: number;
}

// --- User Types ---

export interface UserPreferences {
    theme: 'dark' | 'light' | 'system';
    biometricEnabled?: boolean;
    observabilityEnabled?: boolean;
    notifications: boolean;

    // Notification preferences (Settings → Notifications)
    notificationSound?: boolean;
    emailDigest?: 'realtime' | 'daily' | 'weekly' | 'off';
    agentActivityAlerts?: boolean;
    budgetAlerts?: boolean;

    // Appearance preferences (Settings → Appearance)
    compactMode?: boolean;
    animationsEnabled?: boolean;
    /** Whether new Cognitive Logic cards start expanded. Defaults to false. */
    showCognitiveLogicByDefault?: boolean;

    // App Updates (Settings -> Security)
    updateChannel?: 'stable' | 'beta';

    // Agent Strategy
    wisdomPoolOptIn?: boolean;
    /** Judgment layer: how many unsolicited ideas agents may offer (never execute). Default: 'balanced'. */
    agentAmbition?: 'focused' | 'balanced' | 'ideas';
    /** v1.5: Track user idea-acceptances for consent-based dial promotion. Only ask ONCE when threshold hit. */
    ideaAcceptanceCount?: number;
    /** v1.5: Unix timestamp of last ambition-dial promotion offer (prevents repeated asks). */
    lastAmbitionPromptTime?: number;

    /** Allow extensibility — callers must narrow before use */
    [key: string]: unknown;
}

export interface ShippingAddress {
    street: string;
    city: string;
    state: string;
    zip: string;
    country: string;
}

export interface UserMembership {
    tier: 'free' | 'pro' | 'founder' | 'enterprise';
    expiresAt: Timestamp | null;
}

export interface UserProfile {
    id: string; // Unified ID (usually same as uid)
    uid: string;
    email: string | null;
    displayName: string | null;
    photoURL?: string | null;
    createdAt: Timestamp;
    updatedAt: Timestamp;
    lastLoginAt: Timestamp;
    emailVerified: boolean;
    membership: UserMembership;
    preferences: UserPreferences;

    // App Specific Fields
    bio?: string;
    brandKit?: BrandKit;
    creativePreferences?: string; // Legacy 'preferences' string for creative direction
    analyzedTrackIds?: string[];
    knowledgeBase?: KnowledgeDocument[];
    savedWorkflows?: SavedWorkflow[];
    careerStage?: string;
    careerProfile?: string;
    /** Shared progressive context; legacy fields remain during the non-destructive rollout. */
    artistContext?: ArtistContext;
    /** Reference to the canonical Phase 1 artist entity, never an external identifier. */
    artistEntityId?: string;
    artistType?: 'Solo' | 'Band' | 'Collective';
    goals?: string[];
    location?: string; // User's city/region (e.g., "Detroit, MI") — powers spatial awareness in agent prompts
    currentOrganizationId?: string; // Cloud-synced active organization

    // Subscription & Access
    subscriptionTier?: 'free' | 'pro' | 'enterprise' | 'founder';
    tier?: string;
    isFounder?: boolean;

    // Social & Commerce
    accountType: 'fan' | 'artist' | 'label' | 'admin';
    /** Where the app opens: 'collaborations' for an account born on a signing link, until it chooses a workspace (BOS plan §6.1). */
    homeModule?: 'collaborations' | 'studio';
    socialStats?: SocialStats;
    shippingAddress?: ShippingAddress;

    // Legacy support aliases
    avatarUrl?: string;
}
