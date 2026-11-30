import { describe, expect, it } from 'vitest';
import { buildDigitalReplicaNotice, buildDmcaNotice, buildIntimateImageRemovalRequest, missingNoticeFields } from '@/services/legal/takedownNotices';

const sender = { ownerName: 'A. Artist', signature: 'A. Artist', capacity: 'owner' as const, address: '1 Main St', phone: '555-0100', email: 'a@example.com', date: 'November 30, 2026' };

describe('buildDmcaNotice', () => {
    const notice = buildDmcaNotice({ ...sender, platform: 'ExampleTube', workTitle: 'Signal', workType: 'sound recording', infringingUrl: 'https://example.test/1' });

    it('contains each element of 17 U.S.C. 512(c)(3)(A)', () => {
        expect(notice).toContain('/s/ A. Artist'); // (i)
        expect(notice).toContain('Title: Signal'); // (ii)
        expect(notice).toContain('Location: https://example.test/1'); // (iii)
        for (const contact of ['1 Main St', '555-0100', 'a@example.com']) expect(notice).toContain(contact); // (iv)
        expect(notice).toContain('not authorized by the copyright owner, its agent, or the law'); // (v)
        expect(notice).toContain('The information in this notification is accurate.'); // (vi)
        expect(notice).toContain('Under penalty of perjury, I state that I am authorized to act on behalf of the owner'); // (vi)
        expect(missingNoticeFields(notice)).toEqual([]);
    });

    it('limits the perjury statement to authority, as the statute does', () => {
        expect(notice.match(/penalty of perjury/g)).toHaveLength(1);
    });

    it('never signs for the sender or assumes what they own', () => {
        const draft = buildDmcaNotice({ ownerName: 'A. Artist' });
        expect(draft).not.toContain('/s/');
        expect(missingNoticeFields(draft)).toEqual(expect.arrayContaining(['SIGNATURE OF THE SENDER', 'OWNER OR AUTHORIZED AGENT', 'SOUND RECORDING, MUSICAL COMPOSITION, OR OTHER WORK']));
    });
});

describe('buildIntimateImageRemovalRequest', () => {
    it('contains each element of 47 U.S.C. 223a(a)(1)(B) and the 48-hour duty', () => {
        const request = buildIntimateImageRemovalRequest({ ...sender, url: 'https://example.test/2', details: 'I did not consent.' });
        expect(request).toContain('/s/ A. Artist');
        expect(request).toContain('https://example.test/2');
        expect(request).toContain('good faith belief that the intimate visual depiction identified above is not consensual');
        expect(request).toContain('a@example.com');
        expect(request).toContain('48 hours');
        expect(request).toContain('known identical copies');
    });
});

describe('buildDigitalReplicaNotice', () => {
    it('gives knowledge of lack of authorization and does not rely on a bill that is not law', () => {
        const notice = buildDigitalReplicaNotice({ ...sender, recipient: 'ExampleTube', url: 'https://example.test/3', evidenceRef: 'packet-1' });
        expect(notice).toContain('gives you knowledge that the use is not authorized');
        expect(notice).toContain('47-25-1105');
        expect(notice).not.toMatch(/NO FAKES/i);
        expect(notice).not.toContain('512');
    });
});
