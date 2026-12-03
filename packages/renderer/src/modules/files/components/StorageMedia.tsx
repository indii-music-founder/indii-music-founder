import type { ReactNode } from 'react';
import { useResolvedStorageUrl } from '@/hooks/useResolvedStorageUrl';
import { useNetworkQuality } from '@/hooks/useNetworkQuality';

interface StorageMediaProps {
    url: string;
    className: string;
    /** Shown while a gs:// locator resolves, and when it cannot be resolved. */
    fallback: ReactNode;
}

/** Stored files may hold a gs:// locator, which an <img> or <video> cannot load. */
export function StorageImage({ url, className, fallback, alt }: StorageMediaProps & { alt: string }) {
    const { url: src } = useResolvedStorageUrl(url);
    return src ? <img src={src} alt={alt} loading="lazy" className={className} /> : <>{fallback}</>;
}

export function StorageVideo({ url, className, fallback }: StorageMediaProps) {
    const { url: src } = useResolvedStorageUrl(url);
    const { isLowBandwidth } = useNetworkQuality();
    return src ? <video src={src} controls preload={isLowBandwidth ? 'none' : 'metadata'} className={className} /> : <>{fallback}</>;
}
