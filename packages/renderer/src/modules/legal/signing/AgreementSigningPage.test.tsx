import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const { storeState, loadAgreementForSigning, submitAgreementSignature } = vi.hoisted(() => ({
    storeState: { user: null, authLoading: false, setModule: vi.fn() } as {
        user: Record<string, unknown> | null;
        authLoading: boolean;
        setModule: ReturnType<typeof vi.fn>;
    },
    loadAgreementForSigning: vi.fn(),
    submitAgreementSignature: vi.fn(),
}));
vi.mock('@/core/store', () => ({
    useStore: (selector: (state: typeof storeState) => unknown) => selector(storeState),
}));

vi.mock('@/services/legal/AgreementSigningService', async () => {
    const actual = await vi.importActual<typeof import('@/services/legal/AgreementSigningService')>('@/services/legal/AgreementSigningService');
    return { ...actual, loadAgreementForSigning, submitAgreementSignature };
});

import AgreementSigningPage from '@/modules/legal/signing/AgreementSigningPage';

const token = 'T'.repeat(43);
const agreement = {
    agreementId: `agr_${'a'.repeat(40)}`,
    holderName: 'Ada Writer',
    text: 'SPLIT SHEET\n\nAda Writer: 60%',
    textHash: 'f'.repeat(64),
    expiresAt: '2026-12-14T12:00:00.000Z',
};
const httpsError = (code: string, message: string) => Object.assign(new Error(message), { code: `functions/${code}` });

function visit(hash: string) {
    window.history.replaceState(null, '', `/sign${hash}`);
    return render(<AgreementSigningPage />);
}

beforeEach(() => {
    storeState.user = { uid: 'uid-ada', isAnonymous: false, email: 'ada@example.com', emailVerified: true };
    storeState.authLoading = false;
    storeState.setModule = vi.fn().mockResolvedValue(undefined);
    loadAgreementForSigning.mockReset().mockResolvedValue(agreement);
    submitAgreementSignature.mockReset();
});
afterEach(() => window.history.replaceState(null, '', '/'));

describe('AgreementSigningPage', () => {
    it('rejects a link without a valid token and calls nothing', () => {
        visit('#t=short');
        expect(screen.getByRole('alert')).toHaveTextContent('Invalid signing link');
        expect(loadAgreementForSigning).not.toHaveBeenCalled();
    });

    it('asks guests and unverified accounts to fix their account before loading anything', () => {
        storeState.user = { uid: 'guest', isAnonymous: true };
        const { unmount } = visit(`#t=${token}`);
        expect(screen.getByRole('alert')).toHaveTextContent('Guest sessions cannot sign');
        unmount();
        storeState.user = { uid: 'u', isAnonymous: false, email: 'u@example.com', emailVerified: false };
        visit(`#t=${token}`);
        expect(screen.getByRole('alert')).toHaveTextContent('Verify your email');
        expect(loadAgreementForSigning).not.toHaveBeenCalled();
    });

    it('shows the exact text and signs only after a typed name and consent', async () => {
        submitAgreementSignature.mockResolvedValue({ agreementId: agreement.agreementId, status: 'partially_signed' });
        const user = userEvent.setup();
        visit(`#t=${token}`);

        expect(await screen.findByLabelText('Split sheet text')).toHaveTextContent('Ada Writer: 60%');
        expect(loadAgreementForSigning).toHaveBeenCalledWith(token);
        const sign = screen.getByRole('button', { name: 'Sign' });
        expect(sign).toBeDisabled();

        await user.type(screen.getByLabelText(/Type your name/), '  Ada Writer ');
        expect(sign).toBeDisabled();
        await user.click(screen.getByLabelText(/agree to sign it electronically/));
        await user.click(sign);

        expect(submitAgreementSignature).toHaveBeenCalledWith({ token, textHash: agreement.textHash, typedName: 'Ada Writer', consent: true });
        expect(await screen.findByRole('status')).toHaveTextContent('takes effect once everyone listed has signed');
    });

    it('says the sheet is in effect when the last signature lands', async () => {
        submitAgreementSignature.mockResolvedValue({ agreementId: agreement.agreementId, status: 'executed' });
        const user = userEvent.setup();
        visit(`#t=${token}`);
        await user.type(await screen.findByLabelText(/Type your name/), 'Ada Writer');
        await user.click(screen.getByLabelText(/agree to sign it electronically/));
        await user.click(screen.getByRole('button', { name: 'Sign' }));
        expect(await screen.findByRole('status')).toHaveTextContent('this split sheet is in effect');
    });

    it('takes a collaborator on to their split sheets and payouts; the owner signing their own line can just close the page', async () => {
        submitAgreementSignature.mockResolvedValueOnce({ agreementId: agreement.agreementId, status: 'partially_signed', collaborationId: `owner-1_${agreement.agreementId}` });
        const user = userEvent.setup();
        const { unmount } = visit(`#t=${token}`);
        await user.type(await screen.findByLabelText(/Type your name/), 'Ada Writer');
        await user.click(screen.getByLabelText(/agree to sign it electronically/));
        await user.click(screen.getByRole('button', { name: 'Sign' }));
        expect(await screen.findByRole('status')).not.toHaveTextContent('close this page');
        await user.click(screen.getByRole('button', { name: 'See your split sheets and payouts' }));
        expect(storeState.setModule).toHaveBeenCalledWith('collaborations');
        unmount();

        submitAgreementSignature.mockResolvedValueOnce({ agreementId: agreement.agreementId, status: 'executed' });
        visit(`#t=${token}`);
        await user.type(await screen.findByLabelText(/Type your name/), 'Ada Writer');
        await user.click(screen.getByLabelText(/agree to sign it electronically/));
        await user.click(screen.getByRole('button', { name: 'Sign' }));
        expect(await screen.findByRole('status')).toHaveTextContent('You can close this page.');
        expect(screen.queryByRole('button', { name: 'See your split sheets and payouts' })).toBeNull();
    });

    it('shows the server\'s reason for a dead link, but never internal error text', async () => {
        loadAgreementForSigning.mockRejectedValueOnce(httpsError('failed-precondition', 'This signing link has expired. Ask for a new one.'));
        const { unmount } = visit(`#t=${token}`);
        expect(await screen.findByRole('alert')).toHaveTextContent('This signing link has expired');
        unmount();

        loadAgreementForSigning.mockRejectedValueOnce(httpsError('internal', 'Firestore index missing on agreementSigningLinks'));
        visit(`#t=${token}`);
        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent('Something went wrong on our side');
        expect(alert).not.toHaveTextContent('agreementSigningLinks');
    });

    it('offers a reload when the text changed after it was opened', async () => {
        submitAgreementSignature.mockRejectedValueOnce(httpsError('failed-precondition', 'The agreement text changed since you opened it. Reload and read it again.'));
        const user = userEvent.setup();
        visit(`#t=${token}`);
        await user.type(await screen.findByLabelText(/Type your name/), 'Ada Writer');
        await user.click(screen.getByLabelText(/agree to sign it electronically/));
        await user.click(screen.getByRole('button', { name: 'Sign' }));

        await user.click(await screen.findByRole('button', { name: 'Reload the sheet' }));
        await waitFor(() => expect(loadAgreementForSigning).toHaveBeenCalledTimes(2));
    });
});
