import { Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import { InjectDb } from '../../db/db.module';
import type { Db } from '../../db/schema';
import { AppError, badRequest, notFound } from '../../common/errors';
import type { SurchargeConfig, TierConfig } from '../../domain/pricing';

export interface ZoneRow {
  id: string;
  slug: string;
  name_ar: string;
  name_en: string | null;
  status: 'draft' | 'published' | 'paused';
}

export interface ServiceListRow {
  id: string;
  slug: string;
  name_ar: string;
  name_en: string | null;
  description_ar: string;
  pricing_model: string;
  base_price_halalas: number;
  duration_minutes: number;
  category_slug: string;
  category_name_ar: string;
}

@Injectable()
export class CatalogService {
  constructor(@InjectDb() private readonly db: Db) {}

  async categories() {
    const rows = await this.db
      .selectFrom('service_categories')
      .select(['id', 'slug', 'name_ar', 'name_en', 'sort'])
      .where('active', '=', true)
      .orderBy('sort')
      .execute();
    return rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      nameAr: row.name_ar,
      nameEn: row.name_en,
      sort: row.sort,
    }));
  }

  async zones() {
    const rows = await this.db
      .selectFrom('zones')
      .select(['id', 'slug', 'name_ar', 'name_en', 'status'])
      .where('status', '=', 'published')
      .orderBy('name_ar')
      .execute();
    return rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      nameAr: row.name_ar,
      nameEn: row.name_en,
    }));
  }

  async listServices(zoneId?: string) {
    const rows = await this.db
      .selectFrom('services')
      .innerJoin('service_categories', 'service_categories.id', 'services.category_id')
      .select([
        'services.id',
        'services.slug',
        'services.name_ar',
        'services.name_en',
        'services.description_ar',
        'services.pricing_model',
        'services.base_price_halalas',
        'services.duration_minutes',
        'service_categories.slug as category_slug',
        'service_categories.name_ar as category_name_ar',
      ])
      .where('services.status', '=', 'published')
      .where('service_categories.active', '=', true)
      .$if(Boolean(zoneId), (qb) =>
        qb.where((eb) =>
          eb.exists(
            eb
              .selectFrom('service_zones')
              .select('service_zones.service_id')
              .whereRef('service_zones.service_id', '=', 'services.id')
              .where('service_zones.zone_id', '=', zoneId!),
          ),
        ),
      )
      .orderBy('service_categories.sort')
      .orderBy('services.name_ar')
      .execute();

    return rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      nameAr: row.name_ar,
      nameEn: row.name_en,
      descriptionAr: row.description_ar,
      pricingModel: row.pricing_model,
      fromPriceHalalas: row.base_price_halalas,
      durationMinutes: row.duration_minutes,
      categorySlug: row.category_slug,
      categoryNameAr: row.category_name_ar,
    }));
  }

  async getServiceBySlug(slug: string) {
    const service = await this.db
      .selectFrom('services')
      .innerJoin('service_categories', 'service_categories.id', 'services.category_id')
      .selectAll('services')
      .select([
        'service_categories.name_ar as category_name_ar',
        'service_categories.slug as category_slug',
      ])
      .where('services.slug', '=', slug)
      .where('services.status', '=', 'published')
      .executeTakeFirst();
    if (!service) throw notFound('Service not found');

    const options = await this.db
      .selectFrom('service_options')
      .selectAll()
      .where('service_id', '=', service.id)
      .where('active', '=', true)
      .orderBy('sort')
      .execute();
    const zones = await this.db
      .selectFrom('service_zones')
      .innerJoin('zones', 'zones.id', 'service_zones.zone_id')
      .select(['zones.id', 'zones.name_ar'])
      .where('service_zones.service_id', '=', service.id)
      .where('zones.status', '=', 'published')
      .execute();
    const policy = service.cancellation_policy_id
      ? await this.db
          .selectFrom('cancellation_policies')
          .select([
            'slug',
            'name_ar',
            'free_cancel_hours',
            'company_cancel_refund_bps',
            'late_cancel_refund_bps',
          ])
          .where('id', '=', service.cancellation_policy_id)
          .executeTakeFirst()
      : undefined;

    return {
      id: service.id,
      slug: service.slug,
      nameAr: service.name_ar,
      nameEn: service.name_en,
      descriptionAr: service.description_ar,
      descriptionEn: service.description_en,
      categorySlug: service.category_slug,
      categoryNameAr: service.category_name_ar,
      inclusionsAr: service.inclusions_ar,
      exclusionsAr: service.exclusions_ar,
      prepInstructionsAr: service.prep_instructions_ar,
      pricingModel: service.pricing_model,
      basePriceHalalas: service.base_price_halalas,
      durationMinutes: service.duration_minutes,
      maxQuantity: service.max_quantity,
      unitLabelAr: service.unit_label_ar,
      requiresPhotoBefore: service.requires_photo_before,
      options: options.map((option) => ({
        id: option.id,
        kind: option.kind,
        slug: option.slug,
        nameAr: option.name_ar,
        nameEn: option.name_en,
        priceHalalas: option.price_halalas,
        priceDeltaHalalas: option.price_delta_halalas,
        durationDeltaMinutes: option.duration_delta_minutes,
      })),
      zones: zones.map((zone) => ({ id: zone.id, nameAr: zone.name_ar })),
      cancellationPolicy: policy
        ? {
            slug: policy.slug,
            nameAr: policy.name_ar,
            freeCancelHours: policy.free_cancel_hours,
            companyCancelRefundBps: policy.company_cancel_refund_bps,
            lateCancelRefundBps: policy.late_cancel_refund_bps,
          }
        : null,
    };
  }

  /** Resolve a point to a published Buraidah zone (MVP-013). */
  async findZoneForPoint(lat: number, lng: number): Promise<ZoneRow | null> {
    const result = await sql<ZoneRow>`
      SELECT id, slug, name_ar, name_en, status
      FROM zones
      WHERE status = 'published'
        AND ST_Covers(boundary, ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326))
      ORDER BY name_ar
      LIMIT 1
    `.execute(this.db);
    return result.rows[0] ?? null;
  }

  async serviceIdsInZone(serviceId: string, zoneId: string): Promise<boolean> {
    const row = await this.db
      .selectFrom('service_zones')
      .select('service_id')
      .where('service_id', '=', serviceId)
      .where('zone_id', '=', zoneId)
      .executeTakeFirst();
    return Boolean(row);
  }

  /** Full pricing inputs for a set of services (published catalog only). */
  async pricingServices(serviceIds: string[], now: Date, quantities: Record<string, number>) {
    const services = await this.db
      .selectFrom('services')
      .selectAll()
      .where('id', 'in', serviceIds)
      .where('status', '=', 'published')
      .execute();
    if (services.length !== new Set(serviceIds).size)
      throw badRequest('VALIDATION_ERROR', 'A service is unavailable');

    const options = await this.db
      .selectFrom('service_options')
      .selectAll()
      .where('service_id', 'in', serviceIds)
      .where('active', '=', true)
      .execute();
    const rules = await this.db
      .selectFrom('price_rules')
      .selectAll()
      .where('service_id', 'in', serviceIds)
      .where('status', '=', 'published')
      .where('effective_from', '<=', now)
      .where((eb) => eb.or([eb('effective_to', 'is', null), eb('effective_to', '>', now)]))
      .orderBy('version', 'desc')
      .execute();
    const taxIds = services
      .map((service) => service.tax_rate_id)
      .filter((id): id is string => Boolean(id));
    const taxes = taxIds.length
      ? await this.db
          .selectFrom('tax_rates')
          .selectAll()
          .where('id', 'in', taxIds)
          .where('status', '=', 'published')
          .where('effective_from', '<=', now)
          .where((eb) => eb.or([eb('effective_to', 'is', null), eb('effective_to', '>', now)]))
          .execute()
      : [];

    return services.map((service) => {
      const tax = taxes.find((candidate) => candidate.id === service.tax_rate_id);
      const serviceRules = rules.filter((rule) => rule.service_id === service.id);
      const tier = serviceRules.find((rule) => rule.kind === 'tier')?.config as unknown as
        TierConfig | undefined;
      const minimumRule = serviceRules.find((rule) => rule.kind === 'minimum');
      const surchargeRule = serviceRules.find((rule) => rule.kind === 'surcharge');
      return {
        id: service.id,
        nameAr: service.name_ar,
        pricingModel: service.pricing_model,
        basePriceHalalas: service.base_price_halalas,
        quantity: quantities[service.id] ?? 1,
        maxQuantity: service.max_quantity,
        durationMinutes: service.duration_minutes,
        bufferMinutes: service.buffer_minutes,
        taxBps: tax?.rate_bps ?? 0,
        taxMode: tax?.mode ?? ('exclusive' as const),
        options: options
          .filter((option) => option.service_id === service.id)
          .map((option) => ({
            id: option.id,
            kind: option.kind,
            nameAr: option.name_ar,
            priceHalalas: option.price_halalas,
            priceDeltaHalalas: option.price_delta_halalas,
            durationDeltaMinutes: option.duration_delta_minutes,
          })),
        ...(tier ? { tier } : {}),
        ...(minimumRule
          ? {
              minimum: {
                amountHalalas: Number(
                  (minimumRule.config as { amountHalalas?: number }).amountHalalas ?? 0,
                ),
                labelAr: String(
                  (minimumRule.config as { labelAr?: string }).labelAr ?? 'الحد الأدنى للطلب',
                ),
              },
            }
          : {}),
        surcharges: surchargeRule ? [surchargeRule.config as unknown as SurchargeConfig] : [],
        serviceRow: service,
      };
    });
  }

  async promotionByCode(code: string) {
    const row = await this.db
      .selectFrom('promotions')
      .selectAll()
      .where(sql<boolean>`upper(code) = ${code.toUpperCase()}`)
      .executeTakeFirst();
    const now = new Date();
    if (!row || !row.active || row.starts_at > now || row.ends_at < now) {
      throw badRequest('VALIDATION_ERROR', 'This promotion code is not valid');
    }
    if (row.max_uses !== null && row.uses >= row.max_uses) {
      throw badRequest('VALIDATION_ERROR', 'This promotion code has reached its limit');
    }
    return {
      id: row.id,
      code: row.code,
      kind: row.kind,
      valueBps: row.value_bps,
      valueHalalas: row.value_halalas,
      maxDiscountHalalas: row.max_discount_halalas,
      minSubtotalHalalas: row.min_subtotal_halalas,
    };
  }

  async adminListServices() {
    const rows = await this.db
      .selectFrom('services')
      .innerJoin('service_categories', 'service_categories.id', 'services.category_id')
      .select([
        'services.id',
        'services.slug',
        'services.name_ar',
        'services.status',
        'services.pricing_model',
        'services.base_price_halalas',
        'services.duration_minutes',
        'service_categories.name_ar as category_name_ar',
        'services.updated_at',
      ])
      .orderBy('services.status')
      .orderBy('services.name_ar')
      .execute();
    return rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      nameAr: row.name_ar,
      status: row.status,
      pricingModel: row.pricing_model,
      basePriceHalalas: row.base_price_halalas,
      durationMinutes: row.duration_minutes,
      categoryNameAr: row.category_name_ar,
      updatedAt: row.updated_at,
    }));
  }

  async createService(input: {
    categoryId: string;
    slug: string;
    nameAr: string;
    nameEn?: string;
    descriptionAr: string;
    pricingModel: 'fixed' | 'per_unit' | 'quantity_tier' | 'quote_required';
    basePriceHalalas: number;
    durationMinutes: number;
    bufferMinutes?: number;
    inclusionsAr?: string[];
    exclusionsAr?: string[];
    prepInstructionsAr?: string;
    requiredSkill?: string;
    equipment?: string[];
    maxQuantity?: number;
    taxRateId?: string;
    cancellationPolicyId?: string;
  }) {
    const category = await this.db
      .selectFrom('service_categories')
      .select('id')
      .where('id', '=', input.categoryId)
      .executeTakeFirst();
    if (!category) throw notFound('Category not found');
    const row = await this.db
      .insertInto('services')
      .values({
        category_id: input.categoryId,
        slug: input.slug,
        name_ar: input.nameAr,
        name_en: input.nameEn ?? null,
        description_ar: input.descriptionAr,
        pricing_model: input.pricingModel,
        base_price_halalas: input.basePriceHalalas,
        duration_minutes: input.durationMinutes,
        buffer_minutes: input.bufferMinutes ?? 30,
        inclusions_ar: input.inclusionsAr ?? [],
        exclusions_ar: input.exclusionsAr ?? [],
        prep_instructions_ar: input.prepInstructionsAr ?? null,
        required_skill: input.requiredSkill ?? null,
        equipment: input.equipment ?? [],
        max_quantity: input.maxQuantity ?? 20,
        tax_rate_id: input.taxRateId ?? null,
        cancellation_policy_id: input.cancellationPolicyId ?? null,
        status: 'draft',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return { id: row.id, status: 'draft' as const };
  }

  async updateService(id: string, input: Record<string, unknown>) {
    const service = await this.db
      .selectFrom('services')
      .select('id')
      .where('id', '=', id)
      .executeTakeFirst();
    if (!service) throw notFound('Service not found');
    const values: Record<string, unknown> = {};
    const mapping: Record<string, string> = {
      nameAr: 'name_ar',
      nameEn: 'name_en',
      descriptionAr: 'description_ar',
      descriptionEn: 'description_en',
      pricingModel: 'pricing_model',
      basePriceHalalas: 'base_price_halalas',
      durationMinutes: 'duration_minutes',
      bufferMinutes: 'buffer_minutes',
      inclusionsAr: 'inclusions_ar',
      exclusionsAr: 'exclusions_ar',
      prepInstructionsAr: 'prep_instructions_ar',
      requiredSkill: 'required_skill',
      equipment: 'equipment',
      maxQuantity: 'max_quantity',
      categoryId: 'category_id',
    };
    for (const [key, column] of Object.entries(mapping)) {
      if (input[key] !== undefined) values[column] = input[key];
    }
    if (Object.keys(values).length === 0) return { updated: false };
    await this.db
      .updateTable('services')
      .set(values as never)
      .where('id', '=', id)
      .execute();
    return { updated: true };
  }

  async setServiceStatus(id: string, status: 'draft' | 'published' | 'archived') {
    const service = await this.db
      .selectFrom('services')
      .select('id')
      .where('id', '=', id)
      .executeTakeFirst();
    if (!service) throw notFound('Service not found');
    await this.db.updateTable('services').set({ status }).where('id', '=', id).execute();
    return { id, status };
  }

  async addOption(
    serviceId: string,
    input: {
      kind: 'variant' | 'addon';
      slug: string;
      nameAr: string;
      nameEn?: string;
      priceHalalas?: number;
      priceDeltaHalalas?: number;
      durationDeltaMinutes?: number;
      sort?: number;
    },
  ) {
    const service = await this.db
      .selectFrom('services')
      .select('id')
      .where('id', '=', serviceId)
      .executeTakeFirst();
    if (!service) throw notFound('Service not found');
    const row = await this.db
      .insertInto('service_options')
      .values({
        service_id: serviceId,
        kind: input.kind,
        slug: input.slug,
        name_ar: input.nameAr,
        name_en: input.nameEn ?? null,
        price_halalas: input.priceHalalas ?? 0,
        price_delta_halalas: input.priceDeltaHalalas ?? 0,
        duration_delta_minutes: input.durationDeltaMinutes ?? 0,
        sort: input.sort ?? 0,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return { id: row.id };
  }

  async adminZones() {
    const result = await sql<{
      id: string;
      slug: string;
      name_ar: string;
      status: string;
      boundary_geojson: string;
    }>`
      SELECT id, slug, name_ar, status, ST_AsGeoJSON(boundary) AS boundary_geojson
      FROM zones ORDER BY name_ar
    `.execute(this.db);
    return result.rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      nameAr: row.name_ar,
      status: row.status,
      boundary: JSON.parse(row.boundary_geojson) as unknown,
    }));
  }

  async createOrUpdateZone(input: {
    slug: string;
    nameAr: string;
    nameEn?: string;
    status: 'draft' | 'published';
    coordinates: number[][][];
  }) {
    const ring = input.coordinates[0];
    if (!ring || ring.length < 4)
      throw new AppError(422, 'VALIDATION_ERROR', 'A polygon ring needs four points');
    const geojson = JSON.stringify({ type: 'Polygon', coordinates: input.coordinates });
    const result = await sql<{ id: string; status: string }>`
      INSERT INTO zones (slug, name_ar, name_en, status, boundary)
      VALUES (${input.slug}, ${input.nameAr}, ${input.nameEn ?? null}, ${input.status},
              ST_SetSRID(ST_GeomFromGeoJSON(${geojson}), 4326))
      ON CONFLICT (slug) DO UPDATE
        SET name_ar = EXCLUDED.name_ar, name_en = EXCLUDED.name_en,
            status = EXCLUDED.status, boundary = EXCLUDED.boundary
      RETURNING id, status
    `.execute(this.db);
    return result.rows[0]!;
  }

  async addServiceZone(serviceId: string, zoneId: string) {
    await this.db
      .insertInto('service_zones')
      .values({ service_id: serviceId, zone_id: zoneId })
      .onConflict((oc) => oc.columns(['service_id', 'zone_id']).doNothing())
      .execute();
    return { linked: true };
  }
}
