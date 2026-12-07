/**
 * Omni workflow model: storyboard and reference types, the gateway response
 * schema, the task list, pose-guide presets, and the helpers the Omni studio uses.
 */
import { z } from 'zod';
import { getDownloadURL, ref } from 'firebase/storage';
import { auth, storage } from '@/services/firebase';
import { CreativeStorageService } from '@/services/creative/CreativeStorageService';

export interface StoryboardFrame {
    id: string;
    timestamp: number;
    previewUrl?: string;
    referenceUri?: string;
    prompt: string;
}

export interface Joint {
    id: string;
    x: number;
    y: number;
    label: string;
}

export interface ReferenceMedia {
    uri: string;
    label: string;
}

export type OmniTask = 'text_to_video' | 'image_to_video' | 'reference_to_video' | 'edit' | 'extend';
export type OmniResolution = '360p' | '720p' | '1080p' | '4k';

export const OmniGatewayResponseSchema = z.object({
    jobId: z.string().trim().min(1),
    resultUri: z.string().startsWith('gs://'),
    interactionId: z.string().trim().min(1),
    task: z.enum(['text_to_video', 'image_to_video', 'reference_to_video', 'edit', 'extend']),
    synthIdApplied: z.literal(true),
});

export const OMNI_TASKS: Array<{ value: OmniTask; label: string; description: string }> = [
    { value: 'text_to_video', label: 'Text to video', description: 'Generate from the prompt and storyboard.' },
    { value: 'image_to_video', label: 'Image to video', description: 'Animate the first image; use any others as references.' },
    { value: 'reference_to_video', label: 'Reference to video', description: 'Guide subjects and style with up to eight images and three short video clips.' },
    { value: 'edit', label: 'Edit video', description: 'Edit an uploaded clip or continue the last Omni result.' },
    { value: 'extend', label: 'Extend video', description: 'Append a seamless 10-second continuation, up to 40 seconds total.' },
];

export interface Bone {
    from: string;
    to: string;
}

export type CallableError = {
    code?: unknown;
    message?: unknown;
    details?: unknown;
};

export function callableErrorMessage(error: unknown): string {
    const err = error as CallableError;
    const details = err?.details;
    if (details && typeof details === 'object') {
        const cause = (details as Record<string, unknown>).cause;
        if (typeof cause === 'string') return cause;
    }
    if (error instanceof Error && error.message) return error.message;
    if (typeof err?.message === 'string') return err.message;
    return 'Omni remix failed.';
}

export async function resolveStorageUrl(uri: string): Promise<string> {
    if (!uri.startsWith('gs://')) return uri;
    const bucketPath = uri.split('/').slice(3).join('/');
    return getDownloadURL(ref(storage, bucketPath));
}

// Visual performance skeletal presets
/** A pose guide: joints (0-100 stage coordinates) and the bones between them. */
export interface PoseFigure {
    joints: Joint[];
    bones: Bone[];
}

export const POSE_COORDINATES: Record<string, PoseFigure> = {
    guitar_solo: {
        joints: [
            { id: 'head', x: 50, y: 15, label: 'Head' },
            { id: 'neck', x: 50, y: 22, label: 'Neck' },
            { id: 'l_shoulder', x: 42, y: 25, label: 'Left Shoulder' },
            { id: 'r_shoulder', x: 58, y: 25, label: 'Right Shoulder' },
            { id: 'l_elbow', x: 35, y: 38, label: 'Left Elbow' },
            { id: 'r_elbow', x: 65, y: 35, label: 'Right Elbow' },
            { id: 'l_wrist', x: 45, y: 45, label: 'Left Wrist' },
            { id: 'r_wrist', x: 72, y: 28, label: 'Right Wrist' },
            { id: 'hip', x: 50, y: 55, label: 'Hip' },
            { id: 'l_knee', x: 44, y: 72, label: 'Left Knee' },
            { id: 'r_knee', x: 56, y: 75, label: 'Right Knee' },
            { id: 'l_ankle', x: 42, y: 90, label: 'Left Ankle' },
            { id: 'r_ankle', x: 58, y: 92, label: 'Right Ankle' }
        ],
        bones: [
            { from: 'head', to: 'neck' },
            { from: 'neck', to: 'l_shoulder' },
            { from: 'neck', to: 'r_shoulder' },
            { from: 'l_shoulder', to: 'l_elbow' },
            { from: 'l_elbow', to: 'l_wrist' },
            { from: 'r_shoulder', to: 'r_elbow' },
            { from: 'r_elbow', to: 'r_wrist' },
            { from: 'neck', to: 'hip' },
            { from: 'hip', to: 'l_knee' },
            { from: 'l_knee', to: 'l_ankle' },
            { from: 'hip', to: 'r_knee' },
            { from: 'r_knee', to: 'r_ankle' }
        ]
    },
    mic_stand_lean: {
        joints: [
            { id: 'head', x: 46, y: 13, label: 'Head' },
            { id: 'neck', x: 47, y: 20, label: 'Neck' },
            { id: 'l_shoulder', x: 38, y: 23, label: 'Left Shoulder' },
            { id: 'r_shoulder', x: 54, y: 23, label: 'Right Shoulder' },
            { id: 'l_elbow', x: 32, y: 35, label: 'Left Elbow' },
            { id: 'r_elbow', x: 52, y: 15, label: 'Right Elbow' },
            { id: 'l_wrist', x: 36, y: 48, label: 'Left Wrist' },
            { id: 'r_wrist', x: 48, y: 10, label: 'Right Wrist' },
            { id: 'hip', x: 48, y: 53, label: 'Hip' },
            { id: 'l_knee', x: 40, y: 70, label: 'Left Knee' },
            { id: 'r_knee', x: 52, y: 72, label: 'Right Knee' },
            { id: 'l_ankle', x: 38, y: 88, label: 'Left Ankle' },
            { id: 'r_ankle', x: 54, y: 90, label: 'Right Ankle' }
        ],
        bones: [
            { from: 'head', to: 'neck' },
            { from: 'neck', to: 'l_shoulder' },
            { from: 'neck', to: 'r_shoulder' },
            { from: 'l_shoulder', to: 'l_elbow' },
            { from: 'l_elbow', to: 'l_wrist' },
            { from: 'r_shoulder', to: 'r_elbow' },
            { from: 'r_elbow', to: 'r_wrist' },
            { from: 'neck', to: 'hip' },
            { from: 'hip', to: 'l_knee' },
            { from: 'l_knee', to: 'l_ankle' },
            { from: 'hip', to: 'r_knee' },
            { from: 'r_knee', to: 'r_ankle' }
        ]
    },
    dj_stance: {
        joints: [
            { id: 'head', x: 50, y: 18, label: 'Head' },
            { id: 'neck', x: 50, y: 25, label: 'Neck' },
            { id: 'l_shoulder', x: 40, y: 28, label: 'Left Shoulder' },
            { id: 'r_shoulder', x: 60, y: 28, label: 'Right Shoulder' },
            { id: 'l_elbow', x: 32, y: 42, label: 'Left Elbow' },
            { id: 'r_elbow', x: 68, y: 42, label: 'Right Elbow' },
            { id: 'l_wrist', x: 42, y: 55, label: 'Left Wrist' },
            { id: 'r_wrist', x: 58, y: 55, label: 'Right Wrist' },
            { id: 'hip', x: 50, y: 60, label: 'Hip' },
            { id: 'l_knee', x: 45, y: 76, label: 'Left Knee' },
            { id: 'r_knee', x: 55, y: 76, label: 'Right Knee' },
            { id: 'l_ankle', x: 42, y: 92, label: 'Left Ankle' },
            { id: 'r_ankle', x: 58, y: 92, label: 'Right Ankle' }
        ],
        bones: [
            { from: 'head', to: 'neck' },
            { from: 'neck', to: 'l_shoulder' },
            { from: 'neck', to: 'r_shoulder' },
            { from: 'l_shoulder', to: 'l_elbow' },
            { from: 'l_elbow', to: 'l_wrist' },
            { from: 'r_shoulder', to: 'r_elbow' },
            { from: 'r_elbow', to: 'r_wrist' },
            { from: 'neck', to: 'hip' },
            { from: 'hip', to: 'l_knee' },
            { from: 'l_knee', to: 'l_ankle' },
            { from: 'hip', to: 'r_knee' },
            { from: 'r_knee', to: 'r_ankle' }
        ]
    },
    vocal_belting: {
        joints: [
            { id: 'head', x: 50, y: 12, label: 'Head' },
            { id: 'neck', x: 50, y: 20, label: 'Neck' },
            { id: 'l_shoulder', x: 38, y: 24, label: 'Left Shoulder' },
            { id: 'r_shoulder', x: 62, y: 24, label: 'Right Shoulder' },
            { id: 'l_elbow', x: 30, y: 38, label: 'Left Elbow' },
            { id: 'r_elbow', x: 70, y: 38, label: 'Right Elbow' },
            { id: 'l_wrist', x: 26, y: 24, label: 'Left Wrist' },
            { id: 'r_wrist', x: 74, y: 24, label: 'Right Wrist' },
            { id: 'hip', x: 50, y: 56, label: 'Hip' },
            { id: 'l_knee', x: 42, y: 74, label: 'Left Knee' },
            { id: 'r_knee', x: 58, y: 74, label: 'Right Knee' },
            { id: 'l_ankle', x: 40, y: 92, label: 'Left Ankle' },
            { id: 'r_ankle', x: 60, y: 92, label: 'Right Ankle' }
        ],
        bones: [
            { from: 'head', to: 'neck' },
            { from: 'neck', to: 'l_shoulder' },
            { from: 'neck', to: 'r_shoulder' },
            { from: 'l_shoulder', to: 'l_elbow' },
            { from: 'l_elbow', to: 'l_wrist' },
            { from: 'r_shoulder', to: 'r_elbow' },
            { from: 'r_elbow', to: 'r_wrist' },
            { from: 'neck', to: 'hip' },
            { from: 'hip', to: 'l_knee' },
            { from: 'l_knee', to: 'l_ankle' },
            { from: 'hip', to: 'r_knee' },
            { from: 'r_knee', to: 'r_ankle' }
        ]
    },
    t_pose: {
        joints: [
            { id: 'head', x: 50, y: 15, label: 'Head' },
            { id: 'neck', x: 50, y: 22, label: 'Neck' },
            { id: 'l_shoulder', x: 36, y: 25, label: 'Left Shoulder' },
            { id: 'r_shoulder', x: 64, y: 25, label: 'Right Shoulder' },
            { id: 'l_elbow', x: 22, y: 25, label: 'Left Elbow' },
            { id: 'r_elbow', x: 78, y: 25, label: 'Right Elbow' },
            { id: 'l_wrist', x: 8, y: 25, label: 'Left Wrist' },
            { id: 'r_wrist', x: 92, y: 25, label: 'Right Wrist' },
            { id: 'hip', x: 50, y: 54, label: 'Hip' },
            { id: 'l_knee', x: 44, y: 72, label: 'Left Knee' },
            { id: 'r_knee', x: 56, y: 72, label: 'Right Knee' },
            { id: 'l_ankle', x: 44, y: 92, label: 'Left Ankle' },
            { id: 'r_ankle', x: 56, y: 92, label: 'Right Ankle' }
        ],
        bones: [
            { from: 'head', to: 'neck' },
            { from: 'neck', to: 'l_shoulder' },
            { from: 'neck', to: 'r_shoulder' },
            { from: 'l_shoulder', to: 'l_elbow' },
            { from: 'l_elbow', to: 'l_wrist' },
            { from: 'r_shoulder', to: 'r_elbow' },
            { from: 'r_elbow', to: 'r_wrist' },
            { from: 'neck', to: 'hip' },
            { from: 'hip', to: 'l_knee' },
            { from: 'l_knee', to: 'l_ankle' },
            { from: 'hip', to: 'r_knee' },
            { from: 'r_knee', to: 'r_ankle' }
        ]
    }
};

/** Upload the signed-in user's reference files to storage; `signedOutMessage` is thrown when nobody is signed in. */
export async function uploadOmniReferences(files: File[], kind: 'image' | 'video', signedOutMessage: string): Promise<ReferenceMedia[]> {
    const userId = auth.currentUser?.uid;
    if (!userId) throw new Error(signedOutMessage);
    return Promise.all(files.map(async file => ({
        uri: await CreativeStorageService.uploadReferenceMedia(userId, file, kind),
        label: file.name,
    })));
}
