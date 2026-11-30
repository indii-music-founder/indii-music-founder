import { describe, expect, it } from 'vitest';
import { buildSigningUrl, readSigningToken } from '@/modules/legal/signing/signingLink';

const token = 'A'.repeat(20) + '-_' + 'b'.repeat(21);

describe('signing links', () => {
    it('puts the token in the fragment so it is never sent to a server', () => {
        const url = buildSigningUrl(token, 'https://app.indii.music/');
        expect(url).toBe(`https://app.indii.music/sign#t=${token}`);
        expect(new URL(url).search).toBe('');
        expect(new URL(url).pathname).toBe('/sign');
    });

    it('round-trips through the location hash', () => {
        expect(readSigningToken(new URL(buildSigningUrl(token, 'https://app.indii.music')).hash)).toBe(token);
    });

    it('rejects missing and malformed tokens', () => {
        expect(readSigningToken('')).toBeNull();
        expect(readSigningToken('#t=short')).toBeNull();
        expect(readSigningToken(`#t=${token}x`)).toBeNull();
        expect(readSigningToken(`#t=${token.slice(0, 42)}%`)).toBeNull();
        expect(() => buildSigningUrl('nope', 'https://app.indii.music')).toThrow();
    });
});
