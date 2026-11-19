import { createHash } from 'node:crypto';
import {
  allocate,
  applyBasisPoints,
  formatMoney,
  halalas,
  multiplyMoney,
  sumMoney,
  type Halalas,
} from '@buraidah/money';

/**
 * Pure pricing engine. Every amount is integer halalas; it knows nothing about
 * HTTP or the database. The pricing hash lets booking creation reject a stale
 * preview with 409 PRICE_CHANGED (MVP-028, MVP-029).
 */
export const PRICING_ENGINE_VERSION = '1.0.0';

export interface TierDefinition {
  min: number;
  max: number;
  unitPriceHalalas: number;
}

export interface TierConfig {
  mode: 'all_units' | 'marginal';
  tiers: TierDefinition[];
}

export interface SurchargeConfig {
  daysOfWeek: number[];
  amountHalalas: number;
  labelAr: string;
}

export interface MinimumConfig {
  amountHalalas: number;
  labelAr: string;
}

export interface PricingServiceInput {
  id: string;
  nameAr: string;
  pricingModel: 'fixed' | 'per_unit' | 'quantity_tier' | 'quote_required';
  basePriceHalalas: number;
  quantity: number;
  maxQuantity: number;
  durationMinutes: number;
  bufferMinutes: number;
  taxBps: number;
  taxMode: 'exclusive' | 'inclusive';
  options: Array<{
    id: string;
    kind: 'variant' | 'addon';
    nameAr: string;
    priceHalalas: number;
    priceDeltaHalalas: number;
    durationDeltaMinutes: number;
  }>;
  tier?: TierConfig;
  surcharges?: SurchargeConfig[];
  minimum?: MinimumConfig;
}

export interface PricingItemInput {
  service: PricingServiceInput;
  selectedOptionIds: string[];
}

export interface PromotionInput {
  id: string;
  code: string;
  kind: 'percent' | 'fixed';
  valueBps: number | null;
  valueHalalas: number | null;
  maxDiscountHalalas: number | null;
  minSubtotalHalalas: number;
}

export interface PricingInput {
  items: PricingItemInput[];
  promotion?: PromotionInput;
  dayOfWeekRiyadh: number;
}

export interface PricingLine {
  kind: 'service' | 'addon' | 'surcharge' | 'minimum';
  serviceId: string;
  descriptionAr: string;
  quantity: number;
  unitPriceHalalas: number;
  lineTotalHalalas: number;
  taxBps: number;
  discountHalalas: number;
  netHalalas: number;
  taxHalalas: number;
}

export interface PricingResult {
  lines: PricingLine[];
  subtotalHalalas: number;
  discountHalalas: number;
  taxHalalas: number;
  totalHalalas: number;
  durationMinutes: number;
  bufferMinutes: number;
  quoteRequired: boolean;
  currency: 'SAR';
  pricingHash: string;
  display: { subtotal: string; discount: string; tax: string; total: string };
}

export type PricingErrorCode =
  'PROMOTION_NOT_ELIGIBLE' | 'QUANTITY_OUT_OF_RANGE' | 'UNKNOWN_OPTION' | 'INVALID_ITEM_COUNT';

export class PricingError extends Error {
  readonly code: PricingErrorCode;
  constructor(code: PricingErrorCode, message: string) {
    super(message);
    this.name = 'PricingError';
    this.code = code;
  }
}

function baseAmounts(service: PricingServiceInput): { unit: Halalas; total: Halalas } {
  if (service.quantity > service.maxQuantity) {
    throw new PricingError(
      'QUANTITY_OUT_OF_RANGE',
      `Maximum quantity for ${service.nameAr} is ${service.maxQuantity}`,
    );
  }
  const quantity = service.pricingModel === 'fixed' ? 1 : service.quantity;
  const base = halalas(BigInt(service.basePriceHalalas));
  if (service.pricingModel !== 'quantity_tier') {
    return { unit: base, total: multiplyMoney(base, quantity) };
  }
  const config = service.tier;
  if (!config || config.tiers.length === 0)
    return { unit: base, total: multiplyMoney(base, quantity) };
  if (config.mode === 'all_units') {
    const tier = config.tiers.find((entry) => quantity >= entry.min && quantity <= entry.max);
    const unit = halalas(BigInt(tier?.unitPriceHalalas ?? service.basePriceHalalas));
    return { unit, total: multiplyMoney(unit, quantity) };
  }
  // Marginal: each tier prices only the units that fall inside it.
  let remaining = quantity;
  let total = 0n;
  let firstTierUnit = config.tiers[0]?.unitPriceHalalas ?? service.basePriceHalalas;
  for (const tier of [...config.tiers].sort((a, b) => a.min - b.min)) {
    const capacity = tier.max - tier.min + 1;
    const units = Math.max(0, Math.min(remaining, capacity));
    if (units > 0) firstTierUnit = tier.unitPriceHalalas;
    total += BigInt(units) * BigInt(tier.unitPriceHalalas);
    remaining -= units;
    if (remaining <= 0) break;
  }
  if (remaining > 0) total += BigInt(remaining) * BigInt(service.basePriceHalalas);
  return { unit: halalas(BigInt(firstTierUnit)), total: halalas(total) };
}

function inclusiveTax(net: number, bps: number): bigint {
  const gross = BigInt(net);
  const rate = BigInt(bps);
  const numerator = gross * rate;
  let tax = numerator / (10_000n + rate);
  if ((numerator % (10_000n + rate)) * 2n >= 10_000n + rate) tax += 1n;
  return tax;
}

export function calculatePrice(input: PricingInput): PricingResult {
  if (input.items.length === 0)
    throw new PricingError('INVALID_ITEM_COUNT', 'At least one service is required');
  if (input.items.length > 5)
    throw new PricingError('INVALID_ITEM_COUNT', 'At most five service lines are allowed');

  const lines: PricingLine[] = [];
  let durationMinutes = 0;
  let bufferMinutes = 0;
  let quoteRequired = false;

  for (const item of input.items) {
    const service = item.service;
    const selected = new Set(item.selectedOptionIds);
    const options = service.options.filter((option) => selected.has(option.id));
    if (options.length !== selected.size) {
      throw new PricingError('UNKNOWN_OPTION', 'An option does not belong to the selected service');
    }

    const quantity = service.pricingModel === 'fixed' ? 1 : service.quantity;
    let variantDelta = 0;
    let optionDuration = 0;
    for (const option of options) {
      optionDuration += option.durationDeltaMinutes;
      if (option.kind === 'variant') variantDelta += option.priceDeltaHalalas;
    }

    const baseAmount = baseAmounts(service);
    const unit = Number(baseAmount.unit) + variantDelta;
    if (unit < 0)
      throw new PricingError('UNKNOWN_OPTION', 'A variant cannot reduce the price below zero');
    const baseTotal = halalas(baseAmount.total + BigInt(variantDelta * quantity));
    if (service.pricingModel === 'quote_required') quoteRequired = true;

    lines.push({
      kind: 'service',
      serviceId: service.id,
      descriptionAr: service.nameAr,
      quantity,
      unitPriceHalalas: unit,
      lineTotalHalalas: Number(baseTotal),
      taxBps: service.taxBps,
      discountHalalas: 0,
      netHalalas: Number(baseTotal),
      taxHalalas: 0,
    });

    for (const option of options) {
      if (option.kind !== 'addon') continue;
      const addonUnit = option.priceHalalas + option.priceDeltaHalalas;
      const addonTotal = multiplyMoney(halalas(BigInt(addonUnit)), quantity);
      lines.push({
        kind: 'addon',
        serviceId: service.id,
        descriptionAr: option.nameAr,
        quantity,
        unitPriceHalalas: addonUnit,
        lineTotalHalalas: Number(addonTotal),
        taxBps: service.taxBps,
        discountHalalas: 0,
        netHalalas: Number(addonTotal),
        taxHalalas: 0,
      });
    }

    for (const surcharge of service.surcharges ?? []) {
      if (!surcharge.daysOfWeek.includes(input.dayOfWeekRiyadh)) continue;
      lines.push({
        kind: 'surcharge',
        serviceId: service.id,
        descriptionAr: surcharge.labelAr,
        quantity: 1,
        unitPriceHalalas: surcharge.amountHalalas,
        lineTotalHalalas: surcharge.amountHalalas,
        taxBps: service.taxBps,
        discountHalalas: 0,
        netHalalas: surcharge.amountHalalas,
        taxHalalas: 0,
      });
    }

    durationMinutes += service.durationMinutes + optionDuration;
    bufferMinutes = Math.max(bufferMinutes, service.bufferMinutes);
  }

  let subtotal = sumMoney(lines.map((line) => halalas(BigInt(line.lineTotalHalalas))));

  for (const item of input.items) {
    const minimum = item.service.minimum;
    if (!minimum || quoteRequired || subtotal >= BigInt(minimum.amountHalalas)) continue;
    const adjustment = BigInt(minimum.amountHalalas) - subtotal;
    lines.push({
      kind: 'minimum',
      serviceId: item.service.id,
      descriptionAr: minimum.labelAr,
      quantity: 1,
      unitPriceHalalas: Number(adjustment),
      lineTotalHalalas: Number(adjustment),
      taxBps: item.service.taxBps,
      discountHalalas: 0,
      netHalalas: Number(adjustment),
      taxHalalas: 0,
    });
    subtotal = halalas(subtotal + adjustment);
  }

  let discount: bigint = 0n;
  if (input.promotion && !quoteRequired) {
    const promotion = input.promotion;
    if (subtotal < BigInt(promotion.minSubtotalHalalas)) {
      throw new PricingError(
        'PROMOTION_NOT_ELIGIBLE',
        'Booking subtotal is below the promotion minimum',
      );
    }
    discount =
      promotion.kind === 'percent'
        ? applyBasisPoints(halalas(subtotal), promotion.valueBps ?? 0)
        : BigInt(promotion.valueHalalas ?? 0);
    if (promotion.maxDiscountHalalas !== null) {
      discount =
        discount > BigInt(promotion.maxDiscountHalalas)
          ? BigInt(promotion.maxDiscountHalalas)
          : discount;
    }
    if (discount > subtotal) discount = subtotal;
    if (discount < 0n) discount = 0n;
  }

  // Discount is allocated across positive lines so line nets sum exactly (MVP-023).
  const discountable = lines.filter((line) => line.lineTotalHalalas > 0);
  if (discount > 0n && discountable.length > 0) {
    const shares = allocate(
      halalas(discount),
      discountable.map((line) => line.lineTotalHalalas),
    );
    discountable.forEach((line, index) => {
      line.discountHalalas = Number(shares[index] ?? 0n);
      line.netHalalas = line.lineTotalHalalas - line.discountHalalas;
    });
  }

  let tax = 0n;
  let addedTax = 0n;
  for (const line of lines) {
    if (line.taxBps <= 0 || line.netHalalas <= 0) continue;
    const taxMode =
      input.items.find((item) => item.service.id === line.serviceId)?.service.taxMode ??
      'exclusive';
    const amount =
      taxMode === 'inclusive'
        ? inclusiveTax(line.netHalalas, line.taxBps)
        : applyBasisPoints(halalas(BigInt(line.netHalalas)), line.taxBps);
    line.taxHalalas = Number(amount);
    tax += amount;
    if (taxMode === 'exclusive') addedTax += amount;
  }

  const total = subtotal - discount + addedTax;
  if (total < 0n) throw new PricingError('PROMOTION_NOT_ELIGIBLE', 'Total cannot be negative');

  const hashPayload = {
    engine: PRICING_ENGINE_VERSION,
    items: input.items.map((item) => ({
      id: item.service.id,
      quantity: item.service.quantity,
      model: item.service.pricingModel,
      base: item.service.basePriceHalalas,
      tier: item.service.tier ?? null,
      minimum: item.service.minimum ?? null,
      taxBps: item.service.taxBps,
      taxMode: item.service.taxMode,
      options: item.selectedOptionIds.slice().sort(),
    })),
    promotion: input.promotion?.code ?? null,
    dayOfWeek: input.dayOfWeekRiyadh,
    lines: lines.map((line) => [
      line.kind,
      line.descriptionAr,
      line.quantity,
      line.lineTotalHalalas,
      line.discountHalalas,
      line.taxHalalas,
    ]),
    totals: [Number(subtotal), Number(discount), Number(tax), Number(total)],
  };
  const pricingHash = createHash('sha256').update(JSON.stringify(hashPayload)).digest('hex');

  return {
    lines,
    subtotalHalalas: Number(subtotal),
    discountHalalas: Number(discount),
    taxHalalas: Number(tax),
    totalHalalas: Number(total),
    durationMinutes: Math.max(30, durationMinutes),
    bufferMinutes,
    quoteRequired,
    currency: 'SAR',
    pricingHash,
    display: {
      subtotal: formatMoney(halalas(subtotal)),
      discount: formatMoney(halalas(discount)),
      tax: formatMoney(halalas(tax)),
      total: formatMoney(halalas(total)),
    },
  };
}
