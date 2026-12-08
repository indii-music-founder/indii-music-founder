import { StateCreator } from 'zustand';

/** Most of one product a cart line may hold; the server checkout refuses more. */
export const MAX_CART_LINE_QUANTITY = 10;

export interface CartItem {
    productId: string;
    title: string;
    /** Unit price in integer cents, shown to the buyer only; checkout re-reads it on the server. */
    price: number;
    currency: string;
    quantity: number;
    artistId: string;
    imageUrl?: string;
}

export interface MarketplaceSlice {
    cart: CartItem[];
    addToCart: (item: CartItem) => void;
    removeFromCart: (productId: string) => void;
    clearCart: () => void;
    cartTotal: () => number;
}

export const createMarketplaceSlice: StateCreator<MarketplaceSlice> = (set, get) => ({
    cart: [],
    addToCart: (item: CartItem) => {
        set((state) => {
            const existing = state.cart.find((c) => c.productId === item.productId);
            if (existing) {
                return {
                    cart: state.cart.map((c) =>
                        c.productId === item.productId
                            ? { ...c, quantity: Math.min(MAX_CART_LINE_QUANTITY, c.quantity + item.quantity) }
                            : c
                    ),
                };
            }
            return { cart: [...state.cart, { ...item, quantity: Math.min(MAX_CART_LINE_QUANTITY, Math.max(1, item.quantity)) }] };
        });
    },
    removeFromCart: (productId: string) => {
        set((state) => ({
            cart: state.cart.filter((c) => c.productId !== productId),
        }));
    },
    clearCart: () => {
        set({ cart: [] });
    },
    cartTotal: () => {
        return get().cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
    },
});
