import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { useStore } from '@/core/store';

const service = vi.hoisted(() => ({
    fetchPublicFounders: vi.fn(),
    fetchFounderRecord: vi.fn(),
}));

vi.mock('@/services/founders/FoundersService', () => ({
    ...service,
    PUBLIC_FOUNDERS_URL: 'https://indii.music/founders',
}));
vi.mock('@/components/share/ShareSheet', () => ({ ShareSheet: { call: vi.fn() } }));

import FoundersRecognition from '@/modules/founders/FoundersRecognition';

const record = (seat: number, name: string) => ({
    seat, name, joinedAt: '2026-12-06T10:00:00.000Z', verificationHash: String(seat).repeat(64), agreementVersion: '1.0.0',
});

describe('FoundersRecognition', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        (useStore as any).setState({ setModule: vi.fn(), user: { uid: 'u-ada' } });
    });

    it('lists the published founders and offers sharing only on the viewer\'s own seat', async () => {
        service.fetchPublicFounders.mockResolvedValue([record(1, 'wiil'), record(2, 'Ada')]);
        service.fetchFounderRecord.mockResolvedValue({ ...record(2, 'Ada') });

        render(<FoundersRecognition />);

        expect(await screen.findByText('wiil')).toBeInTheDocument();
        expect(screen.getByText('Ada')).toBeInTheDocument();
        expect(await screen.findAllByRole('button', { name: /Share my seat/ })).toHaveLength(1);
        expect(service.fetchFounderRecord).toHaveBeenCalledWith('u-ada');
        expect(screen.getByRole('link', { name: 'indii.music/founders' })).toHaveAttribute('href', 'https://indii.music/founders');
    });

    it('shows an error with the public page link when the record cannot be loaded', async () => {
        service.fetchPublicFounders.mockRejectedValue(new Error('offline'));
        service.fetchFounderRecord.mockResolvedValue(null);

        render(<FoundersRecognition />);

        expect((await screen.findByRole('alert')).textContent).toContain('could not be loaded');
        expect(screen.queryByRole('button', { name: /Share my seat/ })).toBeNull();
    });
});
