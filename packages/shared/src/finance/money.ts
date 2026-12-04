/**
 * Exact conversions between typed text and integer money units, with no
 * floating-point step: amounts are parsed digit by digit into micros
 * (1,000,000 = $1.00) and shares into basis units (1,000,000 = 100%), and
 * formatted back with BigInt arithmetic.
 */

const MICROS_DECIMALS = 6;
const BASIS_UNIT_PERCENT_DECIMALS = 4;
const MAX_WHOLE_DOLLARS_DIGITS = 9;

function parseDecimal(text: string, maxDecimals: number, maxWholeDigits: number): { whole: bigint; fraction: bigint; scale: number } | null {
  const trimmed = text.trim().replace(/^\$/, '').replace(/,(?=\d{3}(?:\D|$))/g, '');
  const fractionPart = maxDecimals > 0 ? `(?:\\.(\\d{1,${maxDecimals}}))?` : '()';
  const match = new RegExp(`^(\\d{0,${maxWholeDigits}})${fractionPart}$`).exec(trimmed);
  // Needs at least one digit: "" and "." are not amounts.
  if (!match || (!match[1] && !match[2])) return null;
  const fractionDigits = (match[2] ?? '').padEnd(maxDecimals, '0');
  return { whole: BigInt(match[1] || '0'), fraction: BigInt(fractionDigits || '0'), scale: maxDecimals };
}

/**
 * "12", "12.5", "$1,234.56", ".75" → micros. Up to `maxDecimals` places (at
 * most 6) and nine whole-dollar digits. Returns null for anything else,
 * including negative numbers, exponents and stray characters.
 */
export function parseUsdToMicros(text: string, maxDecimals = 2): number | null {
  if (!Number.isInteger(maxDecimals) || maxDecimals < 0 || maxDecimals > MICROS_DECIMALS) {
    throw new RangeError(`maxDecimals must be 0 to ${MICROS_DECIMALS}.`);
  }
  const parsed = parseDecimal(text, maxDecimals, MAX_WHOLE_DOLLARS_DIGITS);
  if (!parsed) return null;
  const micros = parsed.whole * 1_000_000n + parsed.fraction * 10n ** BigInt(MICROS_DECIMALS - parsed.scale);
  return Number(micros);
}

/** "12.5" → 125,000 basis units. Up to four decimal places, from 0 to 100. Null for anything else. */
export function parsePercentToBasisUnits(text: string): number | null {
  const parsed = parseDecimal(text.replace(/%\s*$/, ''), BASIS_UNIT_PERCENT_DECIMALS, 3);
  if (!parsed) return null;
  const units = parsed.whole * 10_000n + parsed.fraction;
  return units > 1_000_000n ? null : Number(units);
}

/**
 * Micros as US dollars, e.g. 52_000_000 → "$52.00". Rounds half away from zero
 * to `decimals` places (2 by default). With `trim`, drops trailing zeros past
 * two places, e.g. a 4,000-micro rate → "$0.004".
 */
export function formatUsdMicros(value: number, decimals = 2, trim = false): string {
  if (!Number.isSafeInteger(value)) return '—';
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > MICROS_DECIMALS) throw new RangeError(`decimals must be 0 to ${MICROS_DECIMALS}.`);
  const step = 10n ** BigInt(MICROS_DECIMALS - decimals);
  const magnitude = BigInt(Math.abs(value));
  const rounded = (magnitude + step / 2n) / step;
  const scale = 10n ** BigInt(decimals);
  const whole = rounded / scale;
  let fraction = decimals > 0 ? (rounded % scale).toString().padStart(decimals, '0') : '';
  if (trim) fraction = fraction.replace(/0+$/, '').padEnd(Math.min(2, decimals), '0');
  const sign = value < 0 && rounded > 0n ? '-' : '';
  return `${sign}$${whole.toLocaleString('en-US')}${fraction ? `.${fraction}` : ''}`;
}

/** Basis units as a percentage, e.g. 125_000 → "12.5%". */
export function formatBasisUnitsPercent(units: number): string {
  if (!Number.isSafeInteger(units)) return '—';
  const sign = units < 0 ? '-' : '';
  const magnitude = BigInt(Math.abs(units));
  const whole = magnitude / 10_000n;
  const fraction = (magnitude % 10_000n).toString().padStart(4, '0').replace(/0+$/, '');
  return `${sign}${whole}${fraction ? `.${fraction}` : ''}%`;
}
