import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mocks = vi.hoisted(() => ({
    storeState: { user: { uid: 'owner-1' } as { uid: string } | null },
    listReleaseAgreements: vi.fn(),
    createReleaseSplitSheet: vi.fn(),
    issueSigningLinks: vi.fn(),
    cancelAgreement: vi.fn(),
    confirm: vi.fn(),
}));
vi.mock('@/core/store', () => ({
    useStore: (selector: (state: typeof mocks.storeState) => unknown) => selector(mocks.storeState),
}));
vi.mock('@/components/ui/ConfirmDialog', () => ({ ConfirmDialog: { call: mocks.confirm } }));
vi.mock('@/services/legal/AgreementSigningService', async () => {
    const actual = await vi.importActual<typeof import('@/services/legal/AgreementSigningService')>('@/services/legal/AgreementSigningService');
    return {
        ...actual,
        listReleaseAgreements: mocks.listReleaseAgreements,
        createReleaseSplitSheet: mocks.createReleaseSplitSheet,
        issueSigningLinks: mocks.issueSigningLinks,
        cancelAgreement: mocks.cancelAgreement,
    };
});

import { SplitSheetSigningPanel } from '@/modules/legal/signing/SplitSheetSigningPanel';

const agreementId = `agr_${'c'.repeat(40)}`;
const tokenFor = (letter: string) => letter.repeat(43);
const links = [
    { signerId: 's-ada', holderName: 'Ada Writer', token: tokenFor('A'), expiresAt: '2026-12-14T12:00:00.000Z' },
    { signerId: 's-ben', holderName: 'Ben Producer', token: tokenFor('B'), expiresAt: '2026-12-14T12:00:00.000Z' },
];
const sheet = (status: string, signed: string[] = []) => ({
    agreementId,
    status,
    createdAt: '2026-11-30T12:00:00.000Z',
    ...(status === 'executed' ? { executedAt: '2026-12-01T12:00:00.000Z' } : {}),
    signers: ['Ada Writer', 'Ben Producer'].map(holderName => ({
        signerId: `s-${holderName}`,
        holderName,
        status: signed.includes(holderName) ? 'signed' : 'pending',
        ...(signed.includes(holderName) ? { signedAt: '2026-12-01T10:00:00.000Z' } : {}),
    })),
});
const httpsError = (code: string, message: string) => Object.assign(new Error(message), { code: `functions/${code}` });

beforeEach(() => {
    mocks.storeState.user = { uid: 'owner-1' };
    for (const fn of [mocks.listReleaseAgreements, mocks.createReleaseSplitSheet, mocks.issueSigningLinks, mocks.cancelAgreement, mocks.confirm]) fn.mockReset();
    mocks.listReleaseAgreements.mockResolvedValue([]);
});

describe('SplitSheetSigningPanel', () => {
    it('creates the sheet from the release and shows one fragment link per person, once', async () => {
        mocks.createReleaseSplitSheet.mockResolvedValue({ agreementId, created: true, status: 'draft' });
        mocks.issueSigningLinks.mockResolvedValue(links);
        const user = userEvent.setup();
        render(<SplitSheetSigningPanel releaseId="rel-1" />);

        await user.click(await screen.findByRole('button', { name: 'Create split sheet and links' }));

        expect(mocks.listReleaseAgreements).toHaveBeenCalledWith('owner-1', 'rel-1');
        expect(mocks.createReleaseSplitSheet).toHaveBeenCalledWith('rel-1', expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/));
        expect(mocks.issueSigningLinks).toHaveBeenCalledWith(agreementId);
        const adaLink = await screen.findByLabelText('Signing link for Ada Writer');
        expect(adaLink).toHaveValue(`${window.location.origin}/sign#t=${tokenFor('A')}`);
        expect(screen.getByText(/shown only once/)).toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: 'Copy link for Ben Producer' }));
        await expect(navigator.clipboard.readText()).resolves.toBe(`${window.location.origin}/sign#t=${tokenFor('B')}`);
    });

    it('shows who has signed and reissues links only after the owner confirms', async () => {
        mocks.listReleaseAgreements.mockResolvedValue([sheet('partially_signed', ['Ada Writer'])]);
        mocks.issueSigningLinks.mockResolvedValue([links[1]]);
        const user = userEvent.setup();
        render(<SplitSheetSigningPanel releaseId="rel-1" />);

        expect(await screen.findByText('1 of 2 signed.')).toBeInTheDocument();
        expect(screen.getByText('Waiting')).toBeInTheDocument();

        mocks.confirm.mockResolvedValueOnce(false);
        await user.click(screen.getByRole('button', { name: 'Issue new links' }));
        expect(mocks.issueSigningLinks).not.toHaveBeenCalled();

        mocks.confirm.mockResolvedValueOnce(true);
        await user.click(screen.getByRole('button', { name: 'Issue new links' }));
        expect(mocks.issueSigningLinks).toHaveBeenCalledWith(agreementId);
        expect(await screen.findByLabelText('Signing link for Ben Producer')).toBeInTheDocument();
    });

    it('reissues one waiting person\'s link without touching anyone else\'s (ISSUE-1818)', async () => {
        mocks.listReleaseAgreements.mockResolvedValue([sheet('signature_requested')]);
        mocks.issueSigningLinks.mockResolvedValue([links[1]]);
        const user = userEvent.setup();
        render(<SplitSheetSigningPanel releaseId="rel-1" />);

        const resendBen = await screen.findByRole('button', { name: 'New link for Ben Producer' });
        mocks.confirm.mockResolvedValueOnce(false);
        await user.click(resendBen);
        expect(mocks.issueSigningLinks).not.toHaveBeenCalled();

        mocks.confirm.mockResolvedValueOnce(true);
        await user.click(screen.getByRole('button', { name: 'New link for Ben Producer' }));
        expect(mocks.confirm).toHaveBeenLastCalledWith(expect.objectContaining({
            message: expect.stringContaining("Everyone else's link keeps working"),
        }));
        expect(mocks.issueSigningLinks).toHaveBeenCalledWith(agreementId, ['s-Ben Producer']);
        expect(await screen.findByLabelText('Signing link for Ben Producer')).toBeInTheDocument();
        expect(screen.queryByLabelText('Signing link for Ada Writer')).toBeNull();
    });

    it('keeps the other links on screen when one person gets a new link (Codex review on #1191)', async () => {
        mocks.listReleaseAgreements.mockResolvedValue([sheet('signature_requested')]);
        const freshBen = { ...links[1]!, token: tokenFor('C') };
        mocks.issueSigningLinks.mockResolvedValueOnce(links).mockResolvedValueOnce([freshBen]);
        mocks.confirm.mockResolvedValue(true);
        const user = userEvent.setup();
        render(<SplitSheetSigningPanel releaseId="rel-1" />);

        await user.click(await screen.findByRole('button', { name: 'Issue new links' }));
        expect(await screen.findByLabelText('Signing link for Ada Writer')).toHaveValue(`${window.location.origin}/sign#t=${tokenFor('A')}`);

        await user.click(screen.getByRole('button', { name: 'New link for Ben Producer' }));
        expect(await screen.findByLabelText('Signing link for Ben Producer')).toHaveValue(`${window.location.origin}/sign#t=${tokenFor('C')}`);
        // Ada's link is still shown, unchanged
        expect(screen.getByLabelText('Signing link for Ada Writer')).toHaveValue(`${window.location.origin}/sign#t=${tokenFor('A')}`);
        expect(screen.getAllByLabelText(/^Signing link for/)).toHaveLength(2);
    });

    it('offers a per-person link only to people who have not signed, and not on a draft or executed sheet', async () => {
        mocks.listReleaseAgreements.mockResolvedValue([sheet('partially_signed', ['Ada Writer'])]);
        const { unmount } = render(<SplitSheetSigningPanel releaseId="rel-1" />);
        expect(await screen.findByRole('button', { name: 'New link for Ben Producer' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'New link for Ada Writer' })).toBeNull();
        unmount();

        for (const status of ['draft', 'executed']) {
            mocks.listReleaseAgreements.mockResolvedValue([sheet(status, status === 'executed' ? ['Ada Writer', 'Ben Producer'] : [])]);
            const view = render(<SplitSheetSigningPanel releaseId="rel-1" />);
            await screen.findByText(status === 'draft' ? '0 of 2 signed.' : /Signed by everyone/);
            expect(screen.queryByRole('button', { name: /^New link for/ })).toBeNull();
            view.unmount();
        }
    });

    it('cancels an unfinished sheet only after a destructive confirmation', async () => {
        mocks.listReleaseAgreements.mockResolvedValueOnce([sheet('signature_requested')]).mockResolvedValue([{ ...sheet('voided') }]);
        mocks.confirm.mockResolvedValue(true);
        const user = userEvent.setup();
        render(<SplitSheetSigningPanel releaseId="rel-1" />);

        await user.click(await screen.findByRole('button', { name: 'Cancel sheet' }));
        expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({ variant: 'destructive' }));
        expect(mocks.cancelAgreement).toHaveBeenCalledWith(agreementId);
        expect(await screen.findByRole('button', { name: 'Create split sheet and links' })).toBeInTheDocument();
    });

    it('treats a fully signed sheet as done: no links, no cancel', async () => {
        mocks.listReleaseAgreements.mockResolvedValue([sheet('executed', ['Ada Writer', 'Ben Producer'])]);
        render(<SplitSheetSigningPanel releaseId="rel-1" />);
        expect(await screen.findByText(/Signed by everyone on/)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Cancel sheet' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Issue new links' })).not.toBeInTheDocument();
    });

    it('does not issue links when the same splits are already signed', async () => {
        mocks.createReleaseSplitSheet.mockResolvedValue({ agreementId, created: false, status: 'executed' });
        const user = userEvent.setup();
        render(<SplitSheetSigningPanel releaseId="rel-1" />);
        await user.click(await screen.findByRole('button', { name: 'Create split sheet and links' }));
        expect(await screen.findByText('These exact splits are already signed by everyone.')).toBeInTheDocument();
        expect(mocks.issueSigningLinks).not.toHaveBeenCalled();
    });

    it('shows why the server refused, such as missing split details', async () => {
        mocks.createReleaseSplitSheet.mockRejectedValue(httpsError('failed-precondition', 'The release is missing split details.'));
        const user = userEvent.setup();
        render(<SplitSheetSigningPanel releaseId="rel-1" />);
        await user.click(await screen.findByRole('button', { name: 'Create split sheet and links' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('The release is missing split details.');
        await waitFor(() => expect(mocks.listReleaseAgreements).toHaveBeenCalledTimes(2));
    });
});
