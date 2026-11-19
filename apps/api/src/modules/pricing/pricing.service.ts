import { Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import type { PricingPreviewInput } from '@buraidah/contracts';
import { InjectDb } from '../../db/db.module';
import type { Db } from '../../db/schema';
import { badRequest, notFound } from '../../common/errors';
import { CatalogService } from '../catalog/catalog.service';
import {
  calculatePrice,
  PricingError,
  type PricingItemInput,
  type PricingResult,
} from '../../domain/pricing';

export function riyadhDayOfWeek(now: Date): number {
  const label = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Riyadh',
    weekday: 'short',
  }).format(now);
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(label);
}

export interface PriceComputation {
  result: PricingResult;
  zoneId: string | null;
  zoneNameAr: string | null;
  services: Array<{ id: string; nameAr: string; serviceRow: { id: string; name_ar: string } }>;
  items: PricingItemInput[];
  promotionId: string | null;
  promotionCode: string | null;
}

@Injectable()
export class PricingService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly catalog: CatalogService,
  ) {}

  /** Resolve the address to a published zone using PostGIS (MVP-013, MVP-016). */
  async resolveAddressZone(
    userId: string,
    addressId: string,
  ): Promise<{ zoneId: string; zoneNameAr: string }> {
    const result = await sql<{ id: string; zone_id: string | null; zone_name: string | null }>`
      SELECT a.id, z.id AS zone_id, z.name_ar AS zone_name
      FROM addresses a
      LEFT JOIN zones z
        ON z.status = 'published' AND a.geom IS NOT NULL AND ST_Covers(z.boundary, a.geom)
      WHERE a.id = ${addressId} AND a.customer_id = ${userId} AND a.deleted_at IS NULL
      LIMIT 1
    `.execute(this.db);
    const row = result.rows[0];
    if (!row) throw notFound('Address not found');
    if (!row.zone_id) {
      throw badRequest(
        'ADDRESS_OUT_OF_ZONE',
        'This address is outside every service zone in Buraidah. Choose a covered address or contact support.',
      );
    }
    return { zoneId: row.zone_id, zoneNameAr: row.zone_name ?? '' };
  }

  async compute(input: {
    userId: string;
    items: PricingPreviewInput['items'];
    addressId?: string;
    promotionCode?: string;
    now?: Date;
  }): Promise<PriceComputation> {
    const now = input.now ?? new Date();
    const quantities: Record<string, number> = {};
    for (const item of input.items) quantities[item.serviceId] = item.quantity;

    const loaded = await this.catalog.pricingServices(
      input.items.map((item) => item.serviceId),
      now,
      quantities,
    );

    let zoneId: string | null = null;
    let zoneNameAr: string | null = null;
    if (input.addressId) {
      const zone = await this.resolveAddressZone(input.userId, input.addressId);
      zoneId = zone.zoneId;
      zoneNameAr = zone.zoneNameAr;
    }

    const pricingItems: PricingItemInput[] = input.items.map((item) => {
      const service = loaded.find((candidate) => candidate.id === item.serviceId);
      if (!service) throw badRequest('VALIDATION_ERROR', 'Service is unavailable');
      return {
        selectedOptionIds: [...item.optionIds, ...item.addOnIds],
        service: {
          id: service.id,
          nameAr: service.nameAr,
          pricingModel: service.pricingModel,
          basePriceHalalas: service.basePriceHalalas,
          quantity: service.quantity,
          maxQuantity: service.maxQuantity,
          durationMinutes: service.durationMinutes,
          bufferMinutes: service.bufferMinutes,
          taxBps: service.taxBps,
          taxMode: service.taxMode,
          options: service.options,
          ...(service.tier ? { tier: service.tier } : {}),
          surcharges: service.surcharges,
          ...(service.minimum ? { minimum: service.minimum } : {}),
        },
      };
    });

    // Service must be offered in the customer's zone.
    if (zoneId) {
      for (const item of input.items) {
        const offered = await this.catalog.serviceIdsInZone(item.serviceId, zoneId);
        if (!offered) {
          throw badRequest(
            'ADDRESS_OUT_OF_ZONE',
            'One of the selected services is not offered in this zone',
          );
        }
      }
    }

    const promotion = input.promotionCode
      ? await this.catalog.promotionByCode(input.promotionCode)
      : undefined;

    let result: PricingResult;
    try {
      result = calculatePrice({
        items: pricingItems,
        ...(promotion ? { promotion } : {}),
        dayOfWeekRiyadh: riyadhDayOfWeek(now),
      });
    } catch (error) {
      if (error instanceof PricingError) throw badRequest('VALIDATION_ERROR', error.message);
      throw error;
    }

    return {
      result,
      zoneId,
      zoneNameAr,
      services: loaded.map((service) => ({
        id: service.id,
        nameAr: service.nameAr,
        serviceRow: { id: service.serviceRow.id, name_ar: service.serviceRow.name_ar },
      })),
      items: pricingItems,
      promotionId: promotion?.id ?? null,
      promotionCode: promotion?.code ?? null,
    };
  }

  async preview(userId: string, input: PricingPreviewInput) {
    const computation = await this.compute({
      userId,
      items: input.items,
      ...(input.addressId ? { addressId: input.addressId } : {}),
      ...(input.promotionCode ? { promotionCode: input.promotionCode } : {}),
    });
    return this.toPreviewResponse(computation);
  }

  toPreviewResponse(computation: PriceComputation) {
    const { result } = computation;
    return {
      currency: result.currency,
      lines: result.lines,
      subtotalHalalas: result.subtotalHalalas,
      discountHalalas: result.discountHalalas,
      taxHalalas: result.taxHalalas,
      totalHalalas: result.totalHalalas,
      durationMinutes: result.durationMinutes,
      quoteRequired: result.quoteRequired,
      pricingHash: result.pricingHash,
      display: result.display,
      zone: computation.zoneId ? { id: computation.zoneId, nameAr: computation.zoneNameAr } : null,
      promotion: computation.promotionCode ? { code: computation.promotionCode } : null,
      paymentMethod: 'online',
      noteAr:
        'الأسعار بالريال السعودي وتشمل ما هو موضح فقط. أي عمل إضافي يتطلب عرض سعر وموافقة صريحة قبل التنفيذ.',
    };
  }
}
