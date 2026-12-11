import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import FoundersCheckout from '@/modules/founders/FoundersCheckout';
import { AGREEMENT_TERMS } from '@/config/founders';

function filterDomProps(props: Record<string, unknown>): Record<string, unknown> {
    const invalid = ['initial', 'animate', 'exit', 'transition', 'whileHover', 'whileTap', 'layout'];
    return Object.fromEntries(Object.entries(props).filter(([key]) => !invalid.includes(key)));
}

vi.mock('motion/react', () => ({
    motion: {
        div: React.forwardRef(({ children, ...p }: React.PropsWithChildren<Record<string, unknown>>, ref: React.Ref<HTMLDivElement>) => <div ref={ref} {...filterDomProps(p)}>{children}</div>),
    },
    AnimatePresence: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));

vi.mock('@/core/store', () => ({
    useStore: (selector: (state: Record<string, unknown>) => unknown) => selector({ setModule: vi.fn(), user: { uid: 'u1', email: 'a@b.c' } }),
}));

vi.mock('@/services/founders/founderFunnel', () => ({
    flushFounderFunnelQueue: vi.fn(),
    trackFounderFunnelEvent: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/services/founders/FoundingOwnerCheckoutService', () => ({
    createFoundingOwnerCheckout: vi.fn(),
    FoundingOwnerCheckoutError: class extends Error {},
    FOUNDING_OWNER_CHECKOUT_UNAVAILABLE_MESSAGE: 'unavailable',
    FOUNDING_OWNER_RECOGNITION_MAX_LENGTH: 120,
}));

describe('FoundersCheckout wording', () => {
    it('opens on the seat terms, which match the agreement and never call it an investment', () => {
        render(<FoundersCheckout />);

        expect(screen.getByRole('heading', { name: 'Founding Owner Seat' })).toBeInTheDocument();
        expect(screen.getByText("Scale's monthly intelligence allowance for your first 12 months")).toBeInTheDocument();
        expect(screen.getByText(`${AGREEMENT_TERMS.storage_gb} GB of storage`)).toBeInTheDocument();
        expect(screen.getByText(/It is not an investment/)).toBeInTheDocument();
        expect(screen.queryByText(/Founding Support|Back the Vision|Infinite utility/)).toBeNull();
        expect(AGREEMENT_TERMS.is_investment).toBe(false);
        expect(AGREEMENT_TERMS).not.toHaveProperty('investment_rollover_basis');
    });

    it('shows the same seat facts on the payment step', () => {
        render(<FoundersCheckout />);
        fireEvent.click(screen.getByRole('button', { name: /Proceed to Payment/ }));

        expect(screen.getByRole('heading', { name: 'Founding Owner Seat' })).toBeInTheDocument();
        expect(screen.getByText('One of 25 seats. Lifetime access to indii Studio.')).toBeInTheDocument();
        expect(screen.getByText('Scale allowance for 12 months')).toBeInTheDocument();
        expect(screen.getByText('$2,500.00')).toBeInTheDocument();
    });
});
