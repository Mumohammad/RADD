/**
 * Halalas: the only money representation in this platform.
 *
 * Money is an integer count of halalas (1 SAR = 100 halalas) held in a bigint.
 * Floating point is never used for money, including intermediate calculations.
 * Every API response, database column and UI value is denominated in SAR and
 * carries integer halalas.
 */

declare const halalaBrand: unique symbol;

/** Integer halalas, branded so a raw number cannot be passed as money. */
export type Halalas = bigint & { readonly [halalaBrand]: true };

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MoneyError';
  }
}

const MAX_HALALAS = 10_000_000_000_000n; // 100 billion SAR guard, far beyond the business

function assertHalalas(value: bigint): void {
  if (value > MAX_HALALAS || value < -MAX_HALALAS) {
    throw new MoneyError('Amount outside the supported halalas range');
  }
}

/** Wrap a bigint that is already an integer count of halalas. */
export function halalas(value: bigint): Halalas {
  if (typeof value !== 'bigint') {
    throw new MoneyError('Halalas must be a bigint, never a float');
  }
  assertHalalas(value);
  return value as Halalas;
}

/** Parse an exact SAR decimal string ("1,234.5") into integer halalas. */
export function sarToHalalas(input: string): Halalas {
  const normalized = input
    .replace(/\u066B/g, '.')
    .replace(/\u066C/g, '')
    .trim();
  const match = /^(-)?(\d{1,3}(?:,\d{3})*|\d+)(?:\.(\d{1,2}))?$/.exec(normalized);
  if (!match) throw new MoneyError(`Invalid SAR amount: ${input}`);
  const negative = match[1] === '-';
  const whole = BigInt(match[2]!.replace(/,/g, ''));
  const fraction = BigInt((match[3] ?? '').padEnd(2, '0'));
  const total = whole * 100n + fraction;
  return halalas(negative ? -total : total);
}

/** Format integer halalas as SAR with Western digits (ADR-006). */
export function formatMoney(value: Halalas): string {
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  const whole = absolute / 100n;
  const fraction = (absolute % 100n).toString().padStart(2, '0');
  const grouped = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}${grouped}.${fraction} SAR`;
}

/** Format for a localized UI, e.g. "1,234.50 ر.س" in Arabic. */
export function formatMoneyLocalized(value: Halalas, language: 'ar' | 'en' = 'ar'): string {
  const amount = formatMoney(value).replace(' SAR', '');
  return language === 'ar' ? `${amount} ر.س` : `${amount} SAR`;
}

export function addMoney(a: Halalas, b: Halalas): Halalas {
  return halalas(a + b);
}

export function subtractMoney(a: Halalas, b: Halalas): Halalas {
  return halalas(a - b);
}

export function sumMoney(values: readonly Halalas[]): Halalas {
  return halalas(values.reduce<bigint>((acc, value) => acc + value, 0n));
}

export function multiplyMoney(amount: Halalas, quantity: number | bigint): Halalas {
  if (typeof quantity === 'number' && !Number.isSafeInteger(quantity)) {
    throw new MoneyError('Quantity must be a safe integer');
  }
  return halalas(amount * BigInt(quantity));
}

/**
 * Apply basis points (1 bp = 0.01%) with half-up rounding away from zero.
 * Used for tax and percentage discounts without floating point.
 */
export function applyBasisPoints(amount: Halalas, basisPoints: number): Halalas {
  if (!Number.isSafeInteger(basisPoints) || basisPoints < 0) {
    throw new MoneyError('Basis points must be a non-negative integer');
  }
  const bps = BigInt(basisPoints);
  const negative = amount < 0n;
  const absolute = negative ? -amount : amount;
  const product = absolute * bps;
  let result = product / 10_000n;
  if ((product % 10_000n) * 2n >= 10_000n) result += 1n;
  return halalas(negative ? -result : result);
}

export function negateMoney(amount: Halalas): Halalas {
  return halalas(-amount);
}

export function maxMoney(a: Halalas, b: Halalas): Halalas {
  return a >= b ? a : b;
}

export function minMoney(a: Halalas, b: Halalas): Halalas {
  return a <= b ? a : b;
}

/**
 * Allocate a total across weights with the largest-remainder method.
 * The returned amounts always sum exactly to the total and never go negative.
 */
export function allocate(total: Halalas, weights: readonly number[]): Halalas[] {
  if (total < 0n) throw new MoneyError('Cannot allocate a negative total');
  if (weights.length === 0) throw new MoneyError('Allocation needs at least one weight');
  if (weights.some((weight) => !Number.isSafeInteger(weight) || weight < 0)) {
    throw new MoneyError('Weights must be non-negative safe integers');
  }
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  if (weightSum === 0) throw new MoneyError('At least one weight must be positive');

  const shares = weights.map((weight) => (total * BigInt(weight)) / BigInt(weightSum));
  const allocated = shares.reduce((sum, share) => sum + share, 0n);
  let remainder = total - allocated;

  const order = weights
    .map((weight, index) => ({
      index,
      frac: (total * BigInt(weight)) % BigInt(weightSum),
    }))
    .sort((a, b) => (a.frac === b.frac ? a.index - b.index : b.frac > a.frac ? 1 : -1));

  for (const entry of order) {
    if (remainder === 0n) break;
    shares[entry.index] = shares[entry.index]! + 1n;
    remainder -= 1n;
  }
  return shares.map((share) => halalas(share));
}

/** True when the value is exactly representable as an integer number of halalas. */
export function isHalalas(value: unknown): value is Halalas {
  return typeof value === 'bigint';
}

/** Serialize money for JSON APIs: integer halalas plus the SAR currency code. */
export function moneyDto(amount: Halalas): { amountHalalas: number; currency: 'SAR' } {
  if (amount > BigInt(Number.MAX_SAFE_INTEGER) || amount < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new MoneyError('Amount cannot be serialized safely');
  }
  return { amountHalalas: Number(amount), currency: 'SAR' };
}
