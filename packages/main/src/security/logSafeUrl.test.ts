import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { logSafeUrl } from './logSafeUrl';

describe('logSafeUrl', () => {
    it('drops session ids, keys, fragments and userinfo but keeps the path', () => {
        expect(logSafeUrl('https://u:p@firestore.googleapis.com/a/Write/channel?gsessionid=abc&SID=def#x'))
            .toBe('https://firestore.googleapis.com/a/Write/channel');
        expect(logSafeUrl('https://securetoken.googleapis.com/v1/token?key=secret'))
            .toBe('https://securetoken.googleapis.com/v1/token');
    });

    it('never echoes inline content or input it cannot parse', () => {
        expect(logSafeUrl('data:text/plain,secret')).toBe('data:');
        expect(logSafeUrl('not a url?key=secret')).toBe('[unparseable url]');
        expect(logSafeUrl(undefined)).toBe('');
    });

    it.each(['index.ts', 'csp.ts'])('%s logs no raw request url', file => {
        const source = readFileSync(path.join(__dirname, file), 'utf8');
        const rawLogs = source.split('\n').filter(l => /log\.\w+\(/.test(l) && /\$\{details\.url/.test(l));
        expect(rawLogs).toEqual([]);
    });
});
