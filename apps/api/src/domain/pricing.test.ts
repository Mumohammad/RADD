import { describe, expect, it } from 'vitest';
import {
  calculatePrice,
  PricingError,
  type PricingInput,
  type PricingServiceInput,
} from './pricing';

const cleaning: PricingServiceInput = {
  id: '11111111-1111-1111-1111-111111111111',
  nameAr: 'تنظيف المنازل',
  pricingModel: 'quantity_tier',
  basePriceHalalas: 15000,
  quantity: 2,
  maxQuantity: 8,
  durationMinutes: 120,
  bufferMinutes: 30,
  taxBps: 1500,
  taxMode: 'exclusive',
  options: [
    {
      id: '22222222-2222-2222-2222-222222222222',
      kind: 'variant',
      nameAr: 'فيلا',
      priceHalalas: 0,
      priceDeltaHalalas: 5000,
      durationDeltaMinutes: 30,
    },
    {
      id: '33333333-3333-3333-3333-333333333333',
      kind: 'addon',
      nameAr: 'تنظيف الفرن',
      priceHalalas: 4000,
      priceDeltaHalalas: 0,
      durationDeltaMinutes: 15,
    },
  ],
  tier: {
    mode: 'all_units',
    tiers: [
      { min: 1, max: 2, unitPriceHalalas: 15000 },
      { min: 3, max: 5, unitPriceHalalas: 13000 },
      { min: 6, max: 8, unitPriceHalalas: 12000 },
    ],
  },
  minimum: { amountHalalas: 15000, labelAr: 'الحد الأدنى للطلب' },
};

function input(
  overrides: Partial<PricingInput> = {},
  service: Partial<PricingServiceInput> = {},
): PricingInput {
  return {
    items: [{ service: { ...cleaning, ...service }, selectedOptionIds: [] }],
    dayOfWeekRiyadh: 0,
    ...overrides,
  };
}

describe('catalog pricing models (MVP-017 to MVP-019)', () => {
  it('prices fixed services once regardless of quantity', () => {
    const result = calculatePrice(
      input({}, { pricingModel: 'fixed', basePriceHalalas: 9900, quantity: 3, minimum: undefined }),
    );
    expect(result.subtotalHalalas).toBe(9900);
    expect(result.lines[0]!.quantity).toBe(1);
  });

  it('prices per-unit services by quantity', () => {
    const result = calculatePrice(
      input({}, { pricingModel: 'per_unit', basePriceHalalas: 12000, quantity: 3 }),
    );
    expect(result.subtotalHalalas).toBe(36000);
  });

  it('supports all-units quantity tiers', () => {
    const two = calculatePrice(input({}, { quantity: 2 }));
    const four = calculatePrice(input({}, { quantity: 4 }));
    expect(two.subtotalHalalas).toBe(30000);
    expect(four.subtotalHalalas).toBe(52000);
  });

  it('supports marginal quantity tiers', () => {
    const result = calculatePrice(
      input(
        {},
        {
          quantity: 4,
          tier: {
            mode: 'marginal',
            tiers: [
              { min: 1, max: 2, unitPriceHalalas: 15000 },
              { min: 3, max: 5, unitPriceHalalas: 13000 },
            ],
          },
        },
      ),
    );
    expect(result.subtotalHalalas).toBe(30000 + 13000 * 2);
  });

  it('rejects quantity above the service maximum', () => {
    expect(() => calculatePrice(input({}, { quantity: 9 }))).toThrow(PricingError);
  });

  it('creates quote-required work with zero automatic charge', () => {
    const result = calculatePrice(
      input({}, { pricingModel: 'quote_required', basePriceHalalas: 0 }),
    );
    expect(result.quoteRequired).toBe(true);
    expect(result.subtotalHalalas).toBeGreaterThanOrEqual(0);
  });
});

describe('visible lines, minimums and surcharges (MVP-020)', () => {
  it('adds add-ons as their own lines', () => {
    const result = calculatePrice(input({}, { quantity: 1 }));
    const withAddon = calculatePrice({
      items: [
        {
          service: { ...cleaning, quantity: 1 },
          selectedOptionIds: ['33333333-3333-3333-3333-333333333333'],
        },
      ],
      dayOfWeekRiyadh: 0,
    });
    expect(result.subtotalHalalas).toBe(15000);
    expect(withAddon.subtotalHalalas).toBe(19000);
    expect(withAddon.lines.some((line) => line.kind === 'addon')).toBe(true);
  });

  it('adds a visible minimum-charge line', () => {
    const result = calculatePrice(input({}, { pricingModel: 'fixed', basePriceHalalas: 5000 }));
    expect(result.subtotalHalalas).toBe(15000);
    expect(result.lines.find((line) => line.kind === 'minimum')?.lineTotalHalalas).toBe(10000);
  });

  it('adds a surcharge only on configured days', () => {
    const service: Partial<PricingServiceInput> = {
      quantity: 1,
      minimum: undefined,
      surcharges: [{ daysOfWeek: [5], amountHalalas: 2500, labelAr: 'بدل يوم الجمعة' }],
    };
    const friday = calculatePrice(input({ dayOfWeekRiyadh: 5 }, service));
    const saturday = calculatePrice({
      ...input({ dayOfWeekRiyadh: 5 }, service),
      dayOfWeekRiyadh: 6,
    });
    expect(friday.subtotalHalalas).toBe(17500);
    expect(saturday.subtotalHalalas).toBe(15000);
  });
});

describe('promotions, tax and totals (MVP-021 to MVP-023, MVP-030)', () => {
  it('applies a percentage discount before tax and caps it', () => {
    const result = calculatePrice(
      input({
        promotion: {
          id: 'p1',
          code: 'SAMPLE10',
          kind: 'percent',
          valueBps: 1000,
          valueHalalas: null,
          maxDiscountHalalas: 2000,
          minSubtotalHalalas: 10000,
        },
      }),
    );
    expect(result.subtotalHalalas).toBe(30000);
    expect(result.discountHalalas).toBe(2000);
    expect(result.taxHalalas).toBe(4200);
    expect(result.totalHalalas).toBe(32200);
  });

  it('allocates the discount so line nets sum exactly to the discounted subtotal', () => {
    const result = calculatePrice({
      items: [
        {
          service: { ...cleaning, quantity: 1 },
          selectedOptionIds: ['33333333-3333-3333-3333-333333333333'],
        },
      ],
      promotion: {
        id: 'p1',
        code: 'SAMPLE10',
        kind: 'percent',
        valueBps: 1000,
        valueHalalas: null,
        maxDiscountHalalas: null,
        minSubtotalHalalas: 0,
      },
      dayOfWeekRiyadh: 0,
    });
    const nets = result.lines.reduce((sum, line) => sum + line.netHalalas, 0);
    const discounts = result.lines.reduce((sum, line) => sum + line.discountHalalas, 0);
    expect(discounts).toBe(result.discountHalalas);
    expect(nets).toBe(result.subtotalHalalas - result.discountHalalas);
    expect(result.discountHalalas).toBe(1900);
  });

  it('never lets a promotion reduce the total below zero', () => {
    const result = calculatePrice(
      input({
        promotion: {
          id: 'p1',
          code: 'HUGE',
          kind: 'fixed',
          valueBps: null,
          valueHalalas: 999999,
          maxDiscountHalalas: null,
          minSubtotalHalalas: 0,
        },
      }),
    );
    expect(result.discountHalalas).toBe(30000);
    expect(result.totalHalalas).toBe(0);
  });

  it('computes tax only on the discounted net', () => {
    const result = calculatePrice(input({}, { quantity: 1, minimum: undefined }));
    expect(result.taxHalalas).toBe(2250);
    expect(result.totalHalalas).toBe(17250);
    expect(result.totalHalalas).toBe(
      result.subtotalHalalas - result.discountHalalas + result.taxHalalas,
    );
  });

  it('supports inclusive tax without adding it to the total', () => {
    const result = calculatePrice(
      input({}, { quantity: 1, minimum: undefined, taxMode: 'inclusive' }),
    );
    expect(result.subtotalHalalas).toBe(15000);
    expect(result.totalHalalas).toBe(15000);
    expect(result.taxHalalas).toBe(1957);
  });

  it('rejects a promotion below its minimum subtotal', () => {
    expect(() =>
      calculatePrice(
        input({
          promotion: {
            id: 'p1',
            code: 'MIN500',
            kind: 'fixed',
            valueBps: null,
            valueHalalas: 5000,
            maxDiscountHalalas: null,
            minSubtotalHalalas: 50000,
          },
        }),
      ),
    ).toThrow(PricingError);
  });
});

describe('duration and pricing hash', () => {
  it('adds variant and add-on duration', () => {
    const result = calculatePrice({
      items: [
        {
          service: { ...cleaning, quantity: 1 },
          selectedOptionIds: [
            '22222222-2222-2222-2222-222222222222',
            '33333333-3333-3333-3333-333333333333',
          ],
        },
      ],
      dayOfWeekRiyadh: 0,
    });
    expect(result.durationMinutes).toBe(165);
  });

  it('is deterministic and changes when the catalog price changes', () => {
    const a = calculatePrice(input());
    const b = calculatePrice(input());
    const changed = calculatePrice(input({}, { basePriceHalalas: 16000 }));
    expect(a.pricingHash).toBe(b.pricingHash);
    expect(a.pricingHash).not.toBe(changed.pricingHash);
  });
});
