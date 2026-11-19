import { describe, expect, it } from 'vitest';
import {
  allocate,
  applyBasisPoints,
  formatMoney,
  formatMoneyLocalized,
  halalas,
  moneyDto,
  MoneyError,
  multiplyMoney,
  sarToHalalas,
  subtractMoney,
  sumMoney,
} from './index';

describe('money parsing and formatting (MVP-027)', () => {
  it('parses exact SAR strings without floating point', () => {
    expect(sarToHalalas('0')).toBe(0n);
    expect(sarToHalalas('0.05')).toBe(5n);
    expect(sarToHalalas('1,234.56')).toBe(123456n);
    expect(sarToHalalas('99.9')).toBe(9990n);
    expect(sarToHalalas('-12.25')).toBe(-1225n);
  });

  it('rejects malformed and over-precise amounts', () => {
    expect(() => sarToHalalas('1.234')).toThrow(MoneyError);
    expect(() => sarToHalalas('abc')).toThrow(MoneyError);
    expect(() => sarToHalalas('')).toThrow(MoneyError);
  });

  it('formats with Western digits and a thousands separator', () => {
    expect(formatMoney(halalas(0n))).toBe('0.00 SAR');
    expect(formatMoney(halalas(123456n))).toBe('1,234.56 SAR');
    expect(formatMoney(halalas(-5n))).toBe('-0.05 SAR');
    expect(formatMoneyLocalized(halalas(2500n), 'ar')).toBe('25.00 ر.س');
    expect(formatMoneyLocalized(halalas(2500n), 'en')).toBe('25.00 SAR');
  });
});

describe('money arithmetic', () => {
  it('adds, subtracts and sums exactly', () => {
    expect(sumMoney([sarToHalalas('10.10'), sarToHalalas('0.20')])).toBe(1030n);
    expect(subtractMoney(sarToHalalas('10'), sarToHalalas('0.01'))).toBe(999n);
    expect(multiplyMoney(sarToHalalas('37.50'), 3)).toBe(11250n);
  });

  it('applies tax basis points with half-up rounding (vectors 7 and 8)', () => {
    expect(applyBasisPoints(halalas(10000n), 1500)).toBe(1500n);
    expect(applyBasisPoints(halalas(101n), 1500)).toBe(15n);
    expect(applyBasisPoints(halalas(1n), 5000)).toBe(1n);
    expect(applyBasisPoints(halalas(0n), 1500)).toBe(0n);
    expect(() => applyBasisPoints(halalas(100n), 12.5)).toThrow(MoneyError);
  });

  it('refuses out-of-range amounts and unsafe serialization', () => {
    expect(() => halalas(10_000_000_000_001n)).toThrow(MoneyError);
    expect(moneyDto(halalas(1234n))).toEqual({ amountHalalas: 1234, currency: 'SAR' });
  });
});

describe('allocation property tests (MVP-023)', () => {
  it('allocates every halala exactly, in every small combination', () => {
    for (let total = 0; total < 120; total += 1) {
      for (let a = 1; a < 8; a += 1) {
        for (let b = 0; b < 8; b += 1) {
          const weights = [a, b, 3];
          const parts = allocate(halalas(BigInt(total)), weights);
          const summed = parts.reduce((sum, part) => sum + part, 0n);
          expect(summed).toBe(BigInt(total));
          expect(parts.every((part) => part >= 0n)).toBe(true);
        }
      }
    }
  });

  it('gives the remainder to the largest fractional share', () => {
    expect(allocate(halalas(100n), [1, 1, 1])).toEqual([34n, 33n, 33n]);
    expect(allocate(halalas(10n), [1, 2])).toEqual([3n, 7n]);
  });

  it('rejects zero or negative weight sets', () => {
    expect(() => allocate(halalas(10n), [0, 0])).toThrow(MoneyError);
    expect(() => allocate(halalas(-1n), [1])).toThrow(MoneyError);
  });
});
