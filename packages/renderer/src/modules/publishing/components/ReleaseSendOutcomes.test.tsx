import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ReleaseSendOutcomes } from '@/modules/publishing/components/ReleaseSendOutcomes';

describe('ReleaseSendOutcomes (ISSUE-1772)', () => {
    it('shows each distributor with what happened there', () => {
        render(<ReleaseSendOutcomes outcomes={[
            { distributorId: 'symphonic', name: 'Symphonic', status: 'sent', message: 'Uploaded to Symphonic by SFTP.' },
            { distributorId: 'distrokid', name: 'DistroKid', status: 'manual', message: 'Nothing was sent to DistroKid.' },
            { distributorId: 'believe', name: 'Believe', status: 'failed', message: 'Nothing was sent to Believe.' },
        ]} />);

        expect(screen.getByTestId('release-send-outcome-symphonic')).toHaveAttribute('data-status', 'sent');
        expect(screen.getByTestId('release-send-outcome-symphonic')).toHaveTextContent('SentUploaded to Symphonic by SFTP.');
        expect(screen.getByTestId('release-send-outcome-distrokid')).toHaveTextContent('Upload it yourself');
        expect(screen.getByTestId('release-send-outcome-believe')).toHaveTextContent('Not sent');
    });

    it('renders nothing when no distributor was chosen', () => {
        const { container } = render(<ReleaseSendOutcomes outcomes={[]} />);
        expect(container).toBeEmptyDOMElement();
    });
});
