import React from 'react';
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const firestore = vi.hoisted(() => ({ getDoc: vi.fn() }));

vi.mock('../lib/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...path: string[]) => path.join('/'),
  getDoc: firestore.getDoc,
}));

import FoundersRecord from './FoundersRecord';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const joinedAt = '2026-08-20T00:00:00.000Z';
const seatOne = { seat: 1, name: 'wiil', joinedAt, agreementVersion: '1.0.0', verificationHash: sha(`wiil|1.0.0|${joinedAt}`) };
const tampered = { seat: 2, name: 'Ada', joinedAt, agreementVersion: '1.0.0', verificationHash: sha(`Somebody else|1.0.0|${joinedAt}`) };

const renderPage = () => render(<MemoryRouter><FoundersRecord /></MemoryRouter>);

describe('FoundersRecord', () => {
  beforeEach(() => firestore.getDoc.mockReset());

  it('lists each seat from founders_meta/summary and recomputes its hash in the browser', async () => {
    firestore.getDoc.mockResolvedValue({ exists: () => true, data: () => ({ count: 2, founders: [tampered, seatOne] }) });

    renderPage();

    expect(await screen.findByText('Seat #1 · wiil')).toBeDefined();
    expect(screen.getByText('Seat #2 · Ada')).toBeDefined();
    expect(screen.getByText(seatOne.verificationHash)).toBeDefined();
    expect(await screen.findByText('Hash matches')).toBeDefined();
    expect(await screen.findByText('Hash does not match')).toBeDefined();
    expect(firestore.getDoc).toHaveBeenCalledWith('founders_meta/summary');
  });

  it('says so plainly when there are no seats or the record cannot be loaded', async () => {
    firestore.getDoc.mockResolvedValueOnce({ exists: () => false, data: () => undefined });
    const { unmount } = renderPage();
    expect(await screen.findByText('No founder seats have been recorded yet.')).toBeDefined();
    unmount();

    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    firestore.getDoc.mockRejectedValueOnce(new Error('offline'));
    renderPage();
    expect((await screen.findByRole('alert')).textContent).toContain('could not be loaded');
  });
});
