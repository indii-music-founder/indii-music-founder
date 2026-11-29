/**
 * Origin and path only. Queries carry Firestore session ids (`gsessionid`,
 * `SID`) and API keys, and userinfo can carry credentials; the main log is a
 * plain file that artists attach to support requests (ISSUE-1731).
 */
export function logSafeUrl(url: string | undefined): string {
    if (!url) return '';
    try {
        const { protocol, host, pathname } = new URL(url);
        return protocol === 'data:' || protocol === 'blob:' ? protocol : `${protocol}//${host}${pathname}`;
    } catch {
        return '[unparseable url]';
    }
}
