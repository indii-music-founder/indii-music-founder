import { TOTAL_SHARE_UNITS } from './shareUnits.js';

/**
 * Exact split of a money amount (integer micros) across share lines measured in
 * basis units (1,000,000 = 100%). Largest remainder in BigInt: every leg gets
 * floor(total * units / 1,000,000), and the few leftover micros go one each to
 * the legs with the largest remainders, ties broken by `key` ascending. The
 * legs always sum to `totalMicros` exactly and none is negative.
 */

export interface BasisUnitShare {
  /** Unique per call; orders ties so the result is deterministic. */
  key: string;
  shareBasisUnits: number;
}

export interface MicrosAllocation {
  key: string;
  amountMicros: number;
}

export function allocateMicrosByBasisUnits(
  totalMicros: number,
  shares: readonly BasisUnitShare[],
): MicrosAllocation[] {
  if (!Number.isSafeInteger(totalMicros) || totalMicros < 0) {
    throw new RangeError(`totalMicros must be a non-negative safe integer; received ${totalMicros}.`);
  }
  if (shares.length === 0) throw new RangeError('At least one share line is required.');
  const keys = new Set<string>();
  let unitSum = 0;
  for (const share of shares) {
    if (!Number.isSafeInteger(share.shareBasisUnits) || share.shareBasisUnits < 0) {
      throw new RangeError(`shareBasisUnits must be a non-negative integer; received ${share.shareBasisUnits}.`);
    }
    if (keys.has(share.key)) throw new RangeError(`Duplicate share key "${share.key}".`);
    keys.add(share.key);
    unitSum += share.shareBasisUnits;
  }
  if (unitSum !== TOTAL_SHARE_UNITS) {
    throw new RangeError(`Share lines total ${unitSum} basis units; exactly ${TOTAL_SHARE_UNITS} is required.`);
  }

  const total = BigInt(totalMicros);
  const denominator = BigInt(TOTAL_SHARE_UNITS);
  const legs = shares.map((share, index) => {
    const numerator = total * BigInt(share.shareBasisUnits);
    return { index, key: share.key, amount: numerator / denominator, remainder: numerator % denominator };
  });
  let leftover = total - legs.reduce((sum, leg) => sum + leg.amount, 0n);
  const byRemainder = [...legs].sort((left, right) => {
    if (left.remainder !== right.remainder) return left.remainder > right.remainder ? -1 : 1;
    return left.key < right.key ? -1 : left.key > right.key ? 1 : 0;
  });
  // leftover < shares.length because each floor drops less than one micro.
  for (let position = 0; leftover > 0n; position += 1, leftover -= 1n) {
    byRemainder[position]!.amount += 1n;
  }
  return legs.map(leg => ({ key: leg.key, amountMicros: Number(leg.amount) }));
}
