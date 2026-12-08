import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import ProductCard from '@/modules/marketplace/components/ProductCard';
import { Product } from '@/services/marketplace/types';

const cartMocks = vi.hoisted(() => ({
    addToCart: vi.fn(),
    cart: [] as Array<{ productId: string; currency: string }>,
    toastSuccess: vi.fn(),
    toastError: vi.fn(),
}));

vi.mock('@/core/context/ToastContext', () => ({
    useToast: () => ({ success: cartMocks.toastSuccess, error: cartMocks.toastError }),
}));

// Mock dependencies
vi.mock('@/services/marketplace/MarketplaceService', () => ({
    MarketplaceService: {
        purchaseProduct: vi.fn(),
        hasCompletedPurchase: vi.fn().mockResolvedValue(false),
    },
}));

vi.mock('@/core/store', () => ({
    useStore: vi.fn((selector) => selector({
        userProfile: { id: 'test-user-id' },
        cart: cartMocks.cart,
        addToCart: cartMocks.addToCart,
    })),
}));

// Mock Lucide icons to avoid rendering issues in tests
vi.mock('lucide-react', async (importOriginal) => ({
    ...(await importOriginal<typeof import('lucide-react')>()),
    ShoppingBag: () => <div data-testid="icon-shopping-bag" />,
    Loader2: () => <div data-testid="icon-loader" />,
    Check: () => <div data-testid="icon-check" />,
}));

describe('ProductCard', () => {
    const mockProduct: Product = {
        id: 'prod-123',
        sellerId: 'seller-123',
        title: 'Test Product',
        description: 'A great product',
        price: 1000,
        currency: 'USD',
        type: 'merch',
        images: ['test-image.jpg'],
        inventory: 10,
        createdAt: '2023-01-01',
        isActive: true,
    };

    it('renders correctly in default variant', () => {
        render(<ProductCard product={mockProduct} />);

        expect(screen.getByText('Test Product')).toBeInTheDocument();
        expect(screen.getByText('A great product')).toBeInTheDocument();
        // Product.price is stored in cents (1000 = $10.00); the card must format, never show raw cents.
        expect(screen.getByText('USD 10.00')).toBeInTheDocument();
        expect(screen.getByText('merch')).toBeInTheDocument();
        expect(screen.getByText('Purchase')).toBeInTheDocument();
    });

    it('renders correctly in embedded variant', () => {
        render(<ProductCard product={mockProduct} variant="embedded" />);

        expect(screen.getByText('Test Product')).toBeInTheDocument();
        // Embedded variant doesn't show description
        expect(screen.queryByText('A great product')).not.toBeInTheDocument();
        expect(screen.getByText('USD 10.00')).toBeInTheDocument();
        expect(screen.getByText('Buy Now')).toBeInTheDocument();
    });

    it('handles out of stock state', () => {
        const outOfStockProduct = { ...mockProduct, inventory: 0 };
        render(<ProductCard product={outOfStockProduct} />);

        expect(screen.getByText('Sold Out')).toBeInTheDocument();
        const button = screen.getByRole('button');
        expect(button).toBeDisabled();
    });

    describe('add to cart (ISSUE-1769)', () => {
        beforeEach(() => {
            cartMocks.addToCart.mockClear();
            cartMocks.toastSuccess.mockClear();
            cartMocks.toastError.mockClear();
            cartMocks.cart.length = 0;
        });

        it('adds one of the product, priced in cents, to the cart', () => {
            render(<ProductCard product={mockProduct} />);
            fireEvent.click(screen.getByRole('button', { name: 'Add Test Product to cart' }));

            expect(cartMocks.addToCart).toHaveBeenCalledWith({
                productId: 'prod-123',
                title: 'Test Product',
                price: 1000,
                currency: 'USD',
                quantity: 1,
                artistId: 'seller-123',
                imageUrl: 'test-image.jpg',
            });
            expect(cartMocks.toastSuccess).toHaveBeenCalled();
        });

        it('is not offered for your own listing', () => {
            render(<ProductCard product={{ ...mockProduct, sellerId: 'test-user-id' }} />);
            expect(screen.queryByRole('button', { name: /to cart/ })).not.toBeInTheDocument();
        });

        it('refuses a product in another currency than the cart', () => {
            cartMocks.cart.push({ productId: 'other', currency: 'EUR' });
            render(<ProductCard product={mockProduct} />);
            fireEvent.click(screen.getByRole('button', { name: 'Add Test Product to cart' }));

            expect(cartMocks.addToCart).not.toHaveBeenCalled();
            expect(cartMocks.toastError).toHaveBeenCalledWith(expect.stringContaining('another currency'));
        });
    });
});
