import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import {
  CurrentUser,
  Public,
  RequestId,
  RequirePermission,
  type AuthUser,
} from '../../common/auth-context';
import { zodBody } from '../../common/zod.pipe';
import { writeAudit } from '../../common/audit';
import { InjectDb } from '../../db/db.module';
import type { Db } from '../../db/schema';
import { CatalogService } from './catalog.service';

const serviceCreateSchema = z.object({
  categoryId: z.string().uuid(),
  slug: z.string().regex(/^[a-z0-9-]{3,80}$/),
  nameAr: z.string().min(2).max(120),
  nameEn: z.string().max(120).optional(),
  descriptionAr: z.string().min(5).max(4000),
  pricingModel: z.enum(['fixed', 'per_unit', 'quantity_tier', 'quote_required']),
  basePriceHalalas: z.number().int().min(0),
  durationMinutes: z.number().int().min(15).max(720),
  bufferMinutes: z.number().int().min(0).max(180).optional(),
  inclusionsAr: z.array(z.string().max(200)).max(30).optional(),
  exclusionsAr: z.array(z.string().max(200)).max(30).optional(),
  prepInstructionsAr: z.string().max(1000).optional(),
  requiredSkill: z.string().max(40).optional(),
  equipment: z.array(z.string().max(80)).max(20).optional(),
  maxQuantity: z.number().int().min(1).max(50).optional(),
});
const serviceUpdateSchema = serviceCreateSchema.partial().omit({ categoryId: true, slug: true });
const statusSchema = z.object({ status: z.enum(['draft', 'published', 'archived']) });
const optionSchema = z.object({
  kind: z.enum(['variant', 'addon']),
  slug: z.string().regex(/^[a-z0-9-]{2,60}$/),
  nameAr: z.string().min(2).max(120),
  nameEn: z.string().max(120).optional(),
  priceHalalas: z.number().int().min(0).optional(),
  priceDeltaHalalas: z.number().int().min(-100000).optional(),
  durationDeltaMinutes: z.number().int().min(-120).max(240).optional(),
  sort: z.number().int().min(0).max(100).optional(),
});
const zoneSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]{2,60}$/),
  nameAr: z.string().min(2).max(120),
  nameEn: z.string().max(120).optional(),
  status: z.enum(['draft', 'published']),
  coordinates: z.array(z.array(z.tuple([z.number(), z.number()]))).min(1),
});
const linkZoneSchema = z.object({ zoneId: z.string().uuid() });

@ApiTags('catalog')
@Controller()
export class CatalogController {
  constructor(
    private readonly catalog: CatalogService,
    @InjectDb() private readonly db: Db,
  ) {}

  @Public()
  @Get('catalog/categories')
  categories() {
    return this.catalog.categories();
  }

  @Public()
  @Get('zones')
  zones() {
    return this.catalog.zones();
  }

  @Public()
  @Get('catalog/services')
  services(@Query('zoneId') zoneId?: string) {
    return this.catalog.listServices(zoneId);
  }

  @Public()
  @Get('catalog/services/:slug')
  service(@Param('slug') slug: string) {
    return this.catalog.getServiceBySlug(slug);
  }

  @Get('admin/catalog/services')
  @RequirePermission('catalog.read')
  adminServices() {
    return this.catalog.adminListServices();
  }

  @Post('admin/catalog/services')
  @HttpCode(201)
  @RequirePermission('catalog.write')
  async createService(
    @Body(zodBody(serviceCreateSchema)) body: z.infer<typeof serviceCreateSchema>,
    @CurrentUser() actor: AuthUser,
    @RequestId() requestId: string,
  ) {
    const created = await this.catalog.createService(body);
    await writeAudit(this.db, {
      actorUserId: actor.id,
      actorRole: actor.role,
      action: 'catalog.service_created',
      entityType: 'service',
      entityId: created.id,
      requestId,
      metadata: { slug: body.slug },
    });
    return created;
  }

  @Patch('admin/catalog/services/:id')
  @RequirePermission('catalog.write')
  async updateService(
    @Param('id') id: string,
    @Body(zodBody(serviceUpdateSchema)) body: z.infer<typeof serviceUpdateSchema>,
    @CurrentUser() actor: AuthUser,
    @RequestId() requestId: string,
  ) {
    const result = await this.catalog.updateService(id, body);
    await writeAudit(this.db, {
      actorUserId: actor.id,
      actorRole: actor.role,
      action: 'catalog.service_updated',
      entityType: 'service',
      entityId: id,
      requestId,
      metadata: { fields: Object.keys(body) },
    });
    return result;
  }

  @Post('admin/catalog/services/:id/status')
  @HttpCode(200)
  @RequirePermission('catalog.write')
  async setStatus(
    @Param('id') id: string,
    @Body(zodBody(statusSchema)) body: z.infer<typeof statusSchema>,
    @CurrentUser() actor: AuthUser,
    @RequestId() requestId: string,
  ) {
    const result = await this.catalog.setServiceStatus(id, body.status);
    await writeAudit(this.db, {
      actorUserId: actor.id,
      actorRole: actor.role,
      action: 'catalog.service_status_changed',
      entityType: 'service',
      entityId: id,
      requestId,
      metadata: { status: body.status },
    });
    return result;
  }

  @Post('admin/catalog/services/:id/options')
  @HttpCode(201)
  @RequirePermission('catalog.write')
  async addOption(
    @Param('id') id: string,
    @Body(zodBody(optionSchema)) body: z.infer<typeof optionSchema>,
    @CurrentUser() actor: AuthUser,
    @RequestId() requestId: string,
  ) {
    const result = await this.catalog.addOption(id, body);
    await writeAudit(this.db, {
      actorUserId: actor.id,
      actorRole: actor.role,
      action: 'catalog.option_created',
      entityType: 'service_option',
      entityId: result.id,
      requestId,
      metadata: { serviceId: id },
    });
    return result;
  }

  @Post('admin/catalog/services/:id/zones')
  @HttpCode(201)
  @RequirePermission('catalog.write')
  async linkZone(
    @Param('id') id: string,
    @Body(zodBody(linkZoneSchema)) body: z.infer<typeof linkZoneSchema>,
    @CurrentUser() actor: AuthUser,
    @RequestId() requestId: string,
  ) {
    const result = await this.catalog.addServiceZone(id, body.zoneId);
    await writeAudit(this.db, {
      actorUserId: actor.id,
      actorRole: actor.role,
      action: 'catalog.service_zone_linked',
      entityType: 'service',
      entityId: id,
      requestId,
      metadata: { zoneId: body.zoneId },
    });
    return result;
  }

  @Get('admin/zones')
  @RequirePermission('zone.write')
  adminZones() {
    return this.catalog.adminZones();
  }

  @Post('admin/zones')
  @HttpCode(201)
  @RequirePermission('zone.write')
  async upsertZone(
    @Body(zodBody(zoneSchema)) body: z.infer<typeof zoneSchema>,
    @CurrentUser() actor: AuthUser,
    @RequestId() requestId: string,
  ) {
    const result = await this.catalog.createOrUpdateZone(body);
    await writeAudit(this.db, {
      actorUserId: actor.id,
      actorRole: actor.role,
      action: 'zone.upserted',
      entityType: 'zone',
      entityId: result.id,
      requestId,
      metadata: { slug: body.slug, status: body.status },
    });
    return result;
  }
}
