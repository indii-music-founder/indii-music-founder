/**
 * Timeline version history (ISSUE-1844).
 *
 * Every saved state can be returned to: versions live beside the project at
 * `users/{uid}/videoProjects/{projectId}/versions/{versionId}`, written by the
 * owner only and never edited. Autosave records a "You" version at most every
 * few minutes; AI tools record one before and after every change they make.
 * Restoring loads the old timeline and records the restore as a new version,
 * so a restore can itself be undone.
 */
import {
    collection,
    doc,
    getDocs,
    limit,
    orderBy,
    query,
    serverTimestamp,
    setDoc,
    type Timestamp,
} from 'firebase/firestore';
import { v4 as uuidv4 } from 'uuid';

import { auth, db } from '@/services/firebase';
import type { VideoProject } from '@/modules/creative/video/store/videoEditorTypes';

export type VersionAuthor = 'user' | 'ai';

export interface VideoVersion {
    id: string;
    author: VersionAuthor;
    label: string;
    createdAt: Date | null;
    clipCount: number;
    durationSeconds: number;
    project: VideoProject;
}

/** Autosave writes a "You" version no more often than this. */
export const AUTO_VERSION_INTERVAL_MS = 3 * 60 * 1000;
const LIST_LIMIT = 100;

const versionsCollection = (uid: string, projectId: string) =>
    collection(db, 'users', uid, 'videoProjects', projectId, 'versions');

/** Firestore rejects `undefined`; JSON round-trip drops it and keeps the timeline exact. */
const plain = (project: VideoProject): VideoProject => JSON.parse(JSON.stringify(project)) as VideoProject;

const lastAuto = new Map<string, { at: number; project: VideoProject }>();

export class VideoVersionService {
    /** Write one version now. Returns its id. */
    static async record(project: VideoProject, author: VersionAuthor, label: string, uid = auth.currentUser?.uid): Promise<string> {
        if (!uid) throw new Error('Sign in to keep version history.');
        const id = `${Date.now().toString(36)}-${uuidv4().slice(0, 8)}`;
        await setDoc(doc(versionsCollection(uid, project.id), id), {
            id,
            userId: uid,
            projectId: project.id,
            author,
            label: label.slice(0, 200),
            clipCount: project.clips.length,
            durationSeconds: project.durationInFrames / (project.fps || 30),
            project: plain(project),
            createdAt: serverTimestamp(),
        });
        lastAuto.set(`${uid}:${project.id}`, { at: Date.now(), project });
        return id;
    }

    /**
     * Called after each successful autosave: records a "You" version when the
     * last one is older than the interval and the timeline actually changed.
     */
    static async recordAutosave(project: VideoProject, uid: string, now = Date.now()): Promise<boolean> {
        const key = `${uid}:${project.id}`;
        const last = lastAuto.get(key);
        if (last && (last.project === project || now - last.at < AUTO_VERSION_INTERVAL_MS)) return false;
        await VideoVersionService.record(project, 'user', 'Your edits', uid);
        return true;
    }

    static async list(projectId: string, uid = auth.currentUser?.uid): Promise<VideoVersion[]> {
        if (!uid) return [];
        const snapshot = await getDocs(query(versionsCollection(uid, projectId), orderBy('createdAt', 'desc'), limit(LIST_LIMIT)));
        return snapshot.docs.map(entry => {
            const data = entry.data() as Record<string, unknown>;
            const created = data.createdAt as Timestamp | null | undefined;
            return {
                id: entry.id,
                author: data.author === 'ai' ? 'ai' : 'user',
                label: typeof data.label === 'string' ? data.label : '',
                createdAt: created && typeof created.toDate === 'function' ? created.toDate() : null,
                clipCount: typeof data.clipCount === 'number' ? data.clipCount : 0,
                durationSeconds: typeof data.durationSeconds === 'number' ? data.durationSeconds : 0,
                project: data.project as VideoProject,
            };
        });
    }

    /**
     * Wrap an AI change: records the timeline before it (when it differs from the
     * last version) and after it, labeled AI. Version failures never block the edit
     * but are returned so the caller can report them.
     */
    static async aroundAiChange<T>(
        label: string,
        getProject: () => VideoProject,
        change: () => Promise<T> | T,
    ): Promise<{ result: T; versionError?: string }> {
        const uid = auth.currentUser?.uid;
        let versionError: string | undefined;
        const before = getProject();
        if (uid) {
            const last = lastAuto.get(`${uid}:${before.id}`);
            if (!last || last.project !== before) {
                await VideoVersionService.record(before, 'user', 'Before AI edit', uid).catch((error: unknown) => {
                    versionError = error instanceof Error ? error.message : String(error);
                });
            }
        }
        const result = await change();
        const after = getProject();
        if (uid && after !== before) {
            await VideoVersionService.record(after, 'ai', label, uid).catch((error: unknown) => {
                versionError = error instanceof Error ? error.message : String(error);
            });
        }
        return { result, versionError };
    }
}
