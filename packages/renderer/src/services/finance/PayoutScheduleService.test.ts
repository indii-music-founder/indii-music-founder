import { describe, expect, it } from 'vitest';
import { dollarsToMicros, microsToDollars } from '@/services/finance/PayoutScheduleService';

describe('dollarsToMicros', () => {
    it('converts typed dollars to exact micros without float drift', () => {
        expect(dollarsToMicros('0')).toBe(0);
        expect(dollarsToMicros('25')).toBe(25_000_000);
        expect(dollarsToMicros('25.5')).toBe(25_500_000);
        expect(dollarsToMicros(' $0.29 ')).toBe(290_000);
        expect(dollarsToMicros('19.99')).toBe(19_990_000);
        expect(dollarsToMicros('9999999.99')).toBe(9_999_999_990_000);
    });

    it('rejects anything that is not a plain amount with at most two decimals', () => {
        for (const bad of ['', '.5', '1.', '1.234', '-1', '1e3', '1,000', 'ten', '12345678']) {
            expect(dollarsToMicros(bad), bad).toBeNull();
        }
    });

    it('round-trips with microsToDollars', () => {
        for (const value of ['0.00', '0.29', '19.99', '25.50', '1000.01']) {
            expect(microsToDollars(dollarsToMicros(value)!)).toBe(value);
        }
    });
});
