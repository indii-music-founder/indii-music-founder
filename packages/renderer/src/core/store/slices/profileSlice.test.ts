import { describe, it, expect, vi, beforeEach } from 'vitest';
import { clearProfileSubscriptionForAccountBoundary, createProfileSlice, ProfileSlice } from '@/core/store/slices/profileSlice';
import { createStore } from 'zustand';
import { saveProfileToStorage, getProfileFromStorage } from '@/services/storage/repository';
import { UserProfile } from '@/modules/workflow/types';

// Mock repository
vi.mock('@/services/storage/repository', () => ({
    saveProfileToStorage: vi.fn().mockResolvedValue(true),
    getProfileFromStorage: vi.fn()
}));

describe('ProfileSlice Persistence', () => {
    let useStore: any;

    const mockProfile: UserProfile = {
        id: 'guest',
        uid: 'guest',
        email: 'guest@example.com',
        displayName: 'Guest User',
        photoURL: null,
        createdAt: { seconds: 0, nanoseconds: 0 } as any,
        updatedAt: { seconds: 0, nanoseconds: 0 } as any,
        lastLoginAt: { seconds: 0, nanoseconds: 0 } as any,
        emailVerified: true,
        membership: { tier: 'pro', expiresAt: null },
        accountType: 'artist',
        bio: 'Test Bio',
        preferences: { theme: 'dark', notifications: true },
        brandKit: {
            colors: [],
            fonts: '',
            brandDescription: '',
            negativePrompt: '',
            socials: {},
            brandAssets: [],
            referenceImages: [],
            releaseDetails: {
                title: '',
                type: '',
                artists: '',
                genre: '',
                mood: '',
                themes: '',
                lyrics: ''
            }
        },
        analyzedTrackIds: [],
        knowledgeBase: [],
        savedWorkflows: [],
        careerStage: 'Established',
        goals: []
    };

    beforeEach(() => {
        vi.clearAllMocks();
        // Create a fresh store for each test
        useStore = createStore<ProfileSlice>((...a) => createProfileSlice(...a));
    });

    it('setUserProfile should update state and save to storage', () => {
        const { setUserProfile } = useStore.getState();

        setUserProfile(mockProfile);

        const stateProfile = useStore.getState().userProfile;
        expect(stateProfile.id).toBe(mockProfile.id);
        expect(stateProfile.bio).toBe(mockProfile.bio);
        expect(stateProfile.updatedAt).toBeDefined();
        
        expect(saveProfileToStorage).toHaveBeenCalledWith(stateProfile);
    });

    it('updateBrandKit should update state and save to storage', async () => {
        const { setUserProfile, updateBrandKit } = useStore.getState();
        setUserProfile(mockProfile);
        vi.mocked(saveProfileToStorage).mockClear();

        await updateBrandKit({ brandDescription: 'New Brand' });

        const stateProfile = useStore.getState().userProfile;
        expect(stateProfile.brandKit.brandDescription).toBe('New Brand');
        expect(stateProfile.updatedAt).toBeDefined();

        expect(saveProfileToStorage).toHaveBeenCalledWith(stateProfile);
    });

    it('updateBrandKit with colors cascades to CSS custom properties and store', async () => {
        const { setUserProfile, updateBrandKit } = useStore.getState();
        setUserProfile(mockProfile);
        vi.mocked(saveProfileToStorage).mockClear();

        await updateBrandKit({ colors: ['#ff007f', '#0070f3', '#fcd34d'] });

        const stateProfile = useStore.getState().userProfile;
        expect(stateProfile.brandKit.colors).toEqual(['#ff007f', '#0070f3', '#fcd34d']);
        expect(saveProfileToStorage).toHaveBeenCalledWith(stateProfile);

        // Verify CSS custom properties set on documentElement
        expect(document.documentElement.style.getPropertyValue('--artist-brand-primary')).toBe('#ff007f');
        expect(document.documentElement.style.getPropertyValue('--artist-brand-secondary')).toBe('#0070f3');
        expect(document.documentElement.style.getPropertyValue('--artist-brand-accent')).toBe('#fcd34d');
    });

    it('loadUserProfile should load profile from storage and hydrate brand colors', async () => {
        const profileWithColors = {
            ...mockProfile,
            brandKit: {
                ...mockProfile.brandKit,
                colors: ['Neon Green (#22c55e)', 'Midnight (#0b0c10)'],
            },
        };
        vi.mocked(getProfileFromStorage).mockResolvedValue(profileWithColors);
        const { loadUserProfile } = useStore.getState();

        await loadUserProfile('test-uid');
        await new Promise(resolve => setTimeout(resolve, 50));

        expect(getProfileFromStorage).toHaveBeenCalledWith('test-uid');
        expect(useStore.getState().userProfile.brandKit.colors).toEqual(['Neon Green (#22c55e)', 'Midnight (#0b0c10)']);
        expect(document.documentElement.style.getPropertyValue('--artist-brand-primary')).toBe('#22c55e');
        expect(document.documentElement.style.getPropertyValue('--artist-brand-secondary')).toBe('#0b0c10');
    });

    it('loadUserProfile should load profile from storage', async () => {
        vi.mocked(getProfileFromStorage).mockResolvedValue(mockProfile);
        const { loadUserProfile } = useStore.getState();

        await loadUserProfile('test-uid');
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(getProfileFromStorage).toHaveBeenCalledWith('test-uid');
        expect(useStore.getState().userProfile).toEqual(mockProfile);
        expect(useStore.getState().isNewProfile).toBe(false);
    });

    it('does not promote a profile to Founder based on its email address', async () => {
        const founderEmailOnlyProfile = {
            ...mockProfile,
            email: 'wiil@indii.music',
            membership: { tier: 'free' as const, expiresAt: null },
        };
        vi.mocked(getProfileFromStorage).mockResolvedValue(founderEmailOnlyProfile);

        await useStore.getState().loadUserProfile('test-uid');
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(useStore.getState().userProfile.membership.tier).toBe('free');
    });

    it('loadUserProfile should use default profile if storage is empty', async () => {
        vi.mocked(getProfileFromStorage).mockResolvedValue(undefined);
        const { loadUserProfile, userProfile: initialDefault } = useStore.getState();

        // Ensure we expect the ID to be updated to the new UID
        const expectedDefault = { ...initialDefault, id: 'test-uid', uid: 'test-uid' };

        await loadUserProfile('test-uid');
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(getProfileFromStorage).toHaveBeenCalledWith('test-uid');
        expect(useStore.getState().userProfile).toEqual(expectedDefault);
        expect(saveProfileToStorage).toHaveBeenCalledWith(expectedDefault);
        expect(useStore.getState().isNewProfile).toBe(true);
    });

    it('marks a profile first created on a signing link to open on its split sheets (BOS plan §6.1)', async () => {
        vi.mocked(getProfileFromStorage).mockResolvedValue(undefined);
        window.history.replaceState(null, '', '/sign#t=abc');
        try {
            await useStore.getState().loadUserProfile('collab-uid');
            await new Promise(resolve => setTimeout(resolve, 0));
            expect(useStore.getState().userProfile).toMatchObject({ uid: 'collab-uid', homeModule: 'collaborations' });
            expect(saveProfileToStorage).toHaveBeenCalledWith(expect.objectContaining({ homeModule: 'collaborations' }));
        } finally {
            window.history.replaceState(null, '', '/');
        }
    });

    it('discards an in-flight profile load after an account boundary', async () => {
        let resolveProfile!: (profile: UserProfile) => void;
        vi.mocked(getProfileFromStorage).mockReturnValue(new Promise(resolve => {
            resolveProfile = resolve;
        }));
        const initialProfile = useStore.getState().userProfile;

        const pendingLoad = useStore.getState().loadUserProfile('account-a');
        await Promise.resolve();
        clearProfileSubscriptionForAccountBoundary();
        resolveProfile(mockProfile);
        await pendingLoad;

        expect(useStore.getState().userProfile).toBe(initialProfile);
    });

    it('keeps profile edits made while the initial load is still in flight', async () => {
        let resolveProfile!: (profile: UserProfile) => void;
        vi.mocked(getProfileFromStorage).mockReturnValue(new Promise(resolve => {
            resolveProfile = resolve;
        }));

        const pendingLoad = useStore.getState().loadUserProfile('test-uid');
        await Promise.resolve();
        // The user picks a career path before the slow stored copy arrives.
        useStore.getState().setUserProfile({ ...mockProfile, id: 'test-uid', uid: 'test-uid', careerProfile: 'dj' });
        resolveProfile({ ...mockProfile, id: 'test-uid', uid: 'test-uid' });
        await pendingLoad;

        expect(useStore.getState().userProfile.careerProfile).toBe('dj');
    });

    it('still applies a stored profile that is newer than the local copy', async () => {
        // No displayName, so the test-harness "already seeded" skip does not apply.
        useStore.getState().setUserProfile({ ...mockProfile, id: 'test-uid', uid: 'test-uid', displayName: '', careerProfile: 'dj' });
        const newerMs = Date.now() + 60_000;
        vi.mocked(getProfileFromStorage).mockResolvedValue({
            ...mockProfile,
            id: 'test-uid',
            uid: 'test-uid',
            careerProfile: 'touring_band',
            updatedAt: { seconds: Math.floor(newerMs / 1000), nanoseconds: 0 } as any,
        });

        await useStore.getState().loadUserProfile('test-uid');

        expect(useStore.getState().userProfile.careerProfile).toBe('touring_band');
    });
});
