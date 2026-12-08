import React from 'react';
import type { Components } from 'react-markdown';

/**
 * Headings written inside a message (agent replies, read-outs) are part of that
 * message, not of the page. Markdown `#` would otherwise render a page-level
 * <h1>; one chat page had 17 of them (ISSUE-1810). The page owns h1 and the
 * conversation h2, so message headings start at h3. Sizes are set here so the
 * look does not depend on the tag.
 */
type HeadingProps = React.HTMLAttributes<HTMLHeadingElement> & { node?: unknown };

const LEVELS = [
    { Tag: 'h3', className: 'text-lg font-bold text-white mt-4 mb-2 first:mt-0' },
    { Tag: 'h4', className: 'text-base font-bold text-white mt-4 mb-2 first:mt-0' },
    { Tag: 'h5', className: 'text-sm font-semibold text-white mt-3 mb-1 first:mt-0' },
    { Tag: 'h6', className: 'text-sm font-semibold text-white/90 mt-3 mb-1 first:mt-0' },
    { Tag: 'h6', className: 'text-sm font-semibold text-white/90 mt-3 mb-1 first:mt-0' },
    { Tag: 'h6', className: 'text-sm font-semibold text-white/90 mt-3 mb-1 first:mt-0' },
] as const;

function heading(level: number) {
    const { Tag, className } = LEVELS[level - 1];
    function MessageHeading({ node: _node, className: extra, ...props }: HeadingProps) {
        return <Tag {...props} className={extra ? `${className} ${extra}` : className} />;
    }
    MessageHeading.displayName = `MessageHeading${level}`;
    return MessageHeading;
}

export const messageHeadingComponents: Components = {
    h1: heading(1),
    h2: heading(2),
    h3: heading(3),
    h4: heading(4),
    h5: heading(5),
    h6: heading(6),
};
