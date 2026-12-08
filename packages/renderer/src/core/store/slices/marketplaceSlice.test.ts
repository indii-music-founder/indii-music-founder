import { describe, expect, it } from 'vitest';
import { create } from 'zustand';
import { createMarketplaceSlice, MAX_CART_LINE_QUANTITY, type MarketplaceSlice } from '@/core/store/slices/marketplaceSlice';

const item = { productId: 'beat', title: 'Beat', price: 1500, currency: 'USD', quantity: 1, artistId: 'seller-a' };

describe('marketplace cart', () => {
    it('adds to one line per product and totals in cents', () => {
        const store = create<MarketplaceSlice>()(createMarketplaceSlice);
        store.getState().addToCart(item);
        store.getState().addToCart(item);
        store.getState().addToCart({ ...item, productId: 'shirt', price: 2500 });

        expect(store.getState().cart).toHaveLength(2);
        expect(store.getState().cart[0].quantity).toBe(2);
        expect(store.getState().cartTotal()).toBe(5500);
    });

    it('never holds more of one product than the checkout accepts', () => {
        const store = create<MarketplaceSlice>()(createMarketplaceSlice);
        store.getState().addToCart({ ...item, quantity: 50 });
        expect(store.getState().cart[0].quantity).toBe(MAX_CART_LINE_QUANTITY);
        store.getState().addToCart(item);
        expect(store.getState().cart[0].quantity).toBe(MAX_CART_LINE_QUANTITY);
    });
});
