import React from 'react';
import { MerchProduct } from '@/modules/merchandise/types';
import { ArrowRight, Palette } from 'lucide-react';
import { toDesignTimestampMillis } from '@/modules/merchandise/services/DesignVersionService';
import { cn } from '@/lib/utils';

interface RecentDesignItemProps {
    product: MerchProduct;
    onClick?: () => void;
}

export const RecentDesignItem = React.memo(({ product, onClick }: RecentDesignItemProps) => {
    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onClick?.();
        }
    };

    return (
        <div
            className={cn(
                "flex items-center gap-4 p-3 rounded-lg hover:bg-white/5 transition-colors cursor-pointer group",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFE135] focus-visible:ring-offset-2 focus-visible:ring-offset-neutral-900"
            )}
            role="button"
            tabIndex={0}
            onClick={onClick}
            onKeyDown={handleKeyDown}
            aria-label={`View details for ${product.title}`}
        >
            <div className="w-12 h-12 bg-neutral-800 rounded-md border border-white/10 flex items-center justify-center overflow-hidden">
                {product.image ? (
                    <img src={product.image} alt="" aria-hidden="true" className="w-full h-full object-cover" />
                ) : (
                    <Palette size={16} aria-hidden="true" className="text-gray-500" />
                )}
            </div>
            <div className="flex-1">
                <h5 className="text-sm font-medium text-white group-hover:text-[#FFE135]">{product.title}</h5>
                <p className="text-xs text-neutral-500">
                    {product.createdAt && typeof product.createdAt === 'object' && 'toDate' in product.createdAt ?
                        // eslint-disable-next-line @typescript-eslint/no-explicit-any
                        `Added ${(typeof (product.createdAt as any).toDate === 'function' ? (product.createdAt as any).toDate() : new Date(product.createdAt as any)).toLocaleDateString('en-US')}` :
                        'Just now'
                    }
                </p>
            </div>
            <ArrowRight size={14} className="text-neutral-600 group-hover:text-white" aria-hidden="true" />
        </div>
    );
}, areRecentDesignPropsEqual);

function areRecentDesignPropsEqual(prevProps: RecentDesignItemProps, nextProps: RecentDesignItemProps) {
    const prev = prevProps.product;
    const next = nextProps.product;

    if (prevProps.onClick !== nextProps.onClick) return false;

    if (prev === next) return true;
    if (prev.id !== next.id) return false;
    if (prev.title !== next.title) return false;
    if (prev.image !== next.image) return false;

    // Check createdAt equality
    if (prev.createdAt === next.createdAt) return true;
    if (!prev.createdAt || !next.createdAt) return false;

    // Handle Firestore Timestamp
    const prevCreatedMs = toDesignTimestampMillis(prev.createdAt);
    const nextCreatedMs = toDesignTimestampMillis(next.createdAt);
    if (prevCreatedMs !== null && nextCreatedMs !== null) {
        return prevCreatedMs === nextCreatedMs;
    }

    // Handle Date objects
    if (prev.createdAt instanceof Date && next.createdAt instanceof Date) {
        return prev.createdAt.getTime() === next.createdAt.getTime();
    }

    return false;
}
