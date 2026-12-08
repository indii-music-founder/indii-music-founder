import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import KnowledgeBase from '@/modules/knowledge/KnowledgeBase';
import { knowledgeBaseService } from '@/modules/knowledge/services/KnowledgeBaseService';

vi.mock('@/modules/knowledge/services/KnowledgeBaseService', () => ({ knowledgeBaseService: { loadDocuments: vi.fn() } }));
const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
vi.mock('@/core/context/ToastContext', () => ({ useToast: () => toast }));
vi.mock('@/modules/knowledge/components/KnowledgeChat', () => ({ KnowledgeChat: () => null }));

const doc = { id: 'r1', title: 'Tour rider', type: 'PDF', size: '1 KB', date: '', status: 'indexed' as const, rawName: 'r1', mimeType: 'application/pdf' };

describe('KnowledgeBase document list (ISSUE-1800)', () => {
    beforeEach(() => vi.clearAllMocks());

    it('says the list failed and retries instead of showing an empty library', async () => {
        vi.mocked(knowledgeBaseService.loadDocuments)
            .mockResolvedValueOnce({ documents: [], failedSources: ['documents', 'legacy', 'wiki'] })
            .mockResolvedValueOnce({ documents: [doc], failedSources: [] });
        render(<KnowledgeBase />);

        expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load your documents.");
        expect(screen.queryByText('No documents found')).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

        expect(await screen.findByText('Tour rider')).toBeInTheDocument();
        await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    });

    it('shows the documents that loaded with a notice when one source failed', async () => {
        vi.mocked(knowledgeBaseService.loadDocuments).mockResolvedValue({ documents: [doc], failedSources: ['legacy'] });
        render(<KnowledgeBase />);

        expect(await screen.findByText('Tour rider')).toBeInTheDocument();
        expect(screen.getByRole('alert')).toHaveTextContent("Some of your documents couldn't load.");
    });
});
