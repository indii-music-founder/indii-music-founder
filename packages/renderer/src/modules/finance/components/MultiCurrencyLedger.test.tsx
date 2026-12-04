import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MultiCurrencyLedger } from '@/modules/finance/components/MultiCurrencyLedger';

describe('MultiCurrencyLedger (ISSUE-1771)', () => {
    it('says it is not connected and shows no exchange rates or converted amounts', () => {
        render(<MultiCurrencyLedger />);

        const view = screen.getByTestId('multi-currency-ledger');
        expect(view).toHaveTextContent('Not connected yet');
        expect(view).toHaveTextContent('No currency conversion is shown');
        // The old view printed fixed rates (1.268, 1.084, …) beside a sync time.
        expect(view.textContent).not.toMatch(/\d+\.\d{2,}/);
        expect(view.textContent).not.toMatch(/UTC|as of/i);
    });

    it('offers no sync control, because there is nothing to sync', () => {
        render(<MultiCurrencyLedger />);

        expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });
});
