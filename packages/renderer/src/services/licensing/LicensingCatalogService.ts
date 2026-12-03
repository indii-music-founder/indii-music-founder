import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { auth, db } from '@/services/firebase';

export interface LicensingCatalogTrack {
    id: string;
    title: string;
    artist: string;
    genre: string;
    mood: string;
    bpm: number | null;
    duration: string;
    isCleared: boolean;
}

/** Artist-owned release metadata for discovery. A release record is not a clearance receipt. */
export async function loadLicensingCatalog(userId: string): Promise<LicensingCatalogTrack[]> {
    if (!userId || auth.currentUser?.uid !== userId) throw new Error('Sign in to load your catalog.');
    const snapshot = await getDocs(query(collection(db, 'proprietaryIngestionReleases'), where('userId', '==', userId), limit(50)));
    if (auth.currentUser?.uid !== userId) throw new Error('The account changed while loading the catalog.');
    return snapshot.docs.map(document => {
        const data = document.data();
        const meta = data.metadata ?? {};
        const bpm = data.audioFeatures?.bpm ?? meta.bpm;
        const title = ([meta.trackTitle, meta.title, data.title] as unknown[]).find(nonemptyText);
        const artist = ([meta.artistName, data.artist] as unknown[]).find(nonemptyText);
        return {
            id: document.id,
            title: title?.trim() ?? 'Untitled release',
            artist: artist?.trim() ?? '',
            genre: typeof meta.genre === 'string' ? meta.genre : '',
            mood: Array.isArray(meta.mood) ? meta.mood.filter((value: unknown) => typeof value === 'string').join(', ') : '',
            bpm: typeof bpm === 'number' && Number.isFinite(bpm) && bpm > 0 ? bpm : null,
            duration: typeof meta.durationFormatted === 'string' ? meta.durationFormatted : '—',
            isCleared: false,
        };
    });
}

function nonemptyText(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0;
}
