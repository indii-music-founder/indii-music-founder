/** Small helpers for the Creative canvas hook: debounce, URL and blob resolution, canvas-state comparison. */
import type { HistoryItem } from '@/core/store';
import { resolveStorageUrl } from '@/services/storage/resolveStorageUrl';
import { CloudStorageService } from '@/services/CloudStorageService';
import { logger } from '@/utils/logger';

// Basic debounce helper
export function debounce<T extends (...args: never[]) => unknown>(
    func: T,
    wait: number
): ((...args: Parameters<T>) => void) & { cancel: () => void } {
    let timeout: ReturnType<typeof setTimeout> | null = null;
    const debounced = (...args: Parameters<T>) => {
        if (timeout) clearTimeout(timeout);
        timeout = setTimeout(() => func(...args), wait);
    };
    debounced.cancel = () => { if (timeout) clearTimeout(timeout); };
    return debounced;
}

export async function resolveEditableImageUrl(item: HistoryItem): Promise<string> {
    const candidates = [item.storageUri, item.url, item.thumbnailUrl].filter((url): url is string => Boolean(url?.trim()));
    let unresolvedStorageUri: string | null = null;

    for (const candidate of candidates) {
        try {
            const resolved = await resolveStorageUrl(candidate);
            if (resolved.startsWith('gs://')) {
                unresolvedStorageUri = resolved;
                continue;
            }
            return resolved;
        } catch (err: unknown) {
            logger.warn('Failed to resolve asset URL:', err);
            continue;
        }
    }

    if (unresolvedStorageUri) {
        throw new Error('Selected asset is still a gs:// Storage URI and could not be resolved for display.');
    }

    throw new Error('Selected asset does not include a displayable image URL.');
}

export async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
    if (dataUrl.startsWith('data:')) {
        return CloudStorageService.dataURItoBlob(dataUrl);
    }

    const response = await fetch(dataUrl);
    return response.blob();
}

/**
 * Serialize just the object list of a fabric toJSON payload. Selection state,
 * viewport transforms and other transient canvas properties never enter the
 * comparison, so "did the artwork content actually change?" stays accurate
 * (ISSUE-1395).
 */
export function serializeCanvasObjects(json: unknown): string {
    if (!json || typeof json !== 'object') return '[]';
    const objects = (json as { objects?: unknown[] }).objects;
    return JSON.stringify(objects ?? []);
}

/**
 * True when a restored canvas-state JSON contains real content beyond the
 * plain base image (drawn annotations / shapes carry data.isAnnotation and
 * no data.isBaseImage). Used so restored annotations travel to the board on
 * the first send without requiring the user to touch the canvas.
 */
export function restoredStateHasContent(savedStateJson: string): boolean {
    try {
        const parsed = JSON.parse(savedStateJson) as { objects?: Array<{ data?: Record<string, unknown> }> };
        return (parsed.objects ?? []).some(obj => !(obj?.data?.isBaseImage === true));
    } catch {
        return false;
    }
}
