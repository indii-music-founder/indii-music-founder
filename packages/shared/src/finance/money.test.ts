import { describe, expect, it } from 'vitest';
import { formatBasisUnitsPercent, formatUsdMicros, parsePercentToBasisUnits, parseUsdToMicros } from './money.js';

describe('parseUsdToMicros', () => {
  it.each([
    ['12', 12_000_000],
    ['12.5', 12_500_000],
    ['$1,234.56', 1_234_560_000],
    ['.75', 750_000],
    ['0', 0],
    [' 0.10 ', 100_000],
    ['999999999.99', 999_999_999_990_000],
  ])('reads %j exactly', (text, micros) => {
    expect(parseUsdToMicros(text)).toBe(micros);
  });

  it('reads up to six places when asked, for per-stream rates', () => {
    expect(parseUsdToMicros('0.004', 6)).toBe(4_000);
    expect(parseUsdToMicros('0.0035', 6)).toBe(3_500);
    expect(parseUsdToMicros('0.0000001', 6)).toBeNull();
  });

  it('is exact where floats are not', () => {
    // 0.1 + 0.2 style drift: 1.005 * 1e6 is 1004999.99... in floating point.
    expect(parseUsdToMicros('1.005', 3)).toBe(1_005_000);
    expect(parseUsdToMicros('4.35')).toBe(4_350_000);
  });

  it.each(['', '.', '-5', '1e3', '12.345', '1,23', 'abc', '1.2.3', '$', '1000000000', 'Infinity', 'NaN'])('refuses %j', text => {
    expect(parseUsdToMicros(text)).toBeNull();
  });

  it('refuses decimals entirely when asked for whole dollars', () => {
    expect(parseUsdToMicros('12', 0)).toBe(12_000_000);
    expect(parseUsdToMicros('12.5', 0)).toBeNull();
    expect(() => parseUsdToMicros('1', 7)).toThrow(RangeError);
  });
});

describe('parsePercentToBasisUnits', () => {
  it.each([['100', 1_000_000], ['12.5', 125_000], ['33.3333', 333_333], ['0', 0], ['50%', 500_000]])('reads %j', (text, units) => {
    expect(parsePercentToBasisUnits(text)).toBe(units);
  });
  it.each(['100.0001', '101', '-1', '12.34567', '', 'x'])('refuses %j', text => {
    expect(parsePercentToBasisUnits(text)).toBeNull();
  });
});

describe('formatUsdMicros', () => {
  it.each([
    [52_000_000, '$52.00'],
    [1_234_567_890_000, '$1,234,567.89'],
    [5_000, '$0.01'],
    [4_999, '$0.00'],
    [-25_000_000, '-$25.00'],
    [-4_999, '$0.00'],
  ])('formats %d as %s', (value, text) => {
    expect(formatUsdMicros(value)).toBe(text);
  });

  it('shows small rates exactly when asked', () => {
    expect(formatUsdMicros(4_000, 6, true)).toBe('$0.004');
    expect(formatUsdMicros(3_500, 6, true)).toBe('$0.0035');
    expect(formatUsdMicros(1_000_000, 6, true)).toBe('$1.00');
  });

  it('never prints a made-up number for an unsafe value', () => {
    expect(formatUsdMicros(1.5)).toBe('—');
    expect(formatUsdMicros(Number.NaN)).toBe('—');
  });

  it('round-trips with the parser', () => {
    for (const text of ['0.01', '12.30', '1,234.56', '999,999,999.99']) {
      expect(formatUsdMicros(parseUsdToMicros(text)!)).toBe(`$${text}`);
    }
  });
});

describe('formatBasisUnitsPercent', () => {
  it.each([[1_000_000, '100%'], [125_000, '12.5%'], [333_333, '33.3333%'], [0, '0%']])('formats %d as %s', (units, text) => {
    expect(formatBasisUnitsPercent(units)).toBe(text);
  });
});
