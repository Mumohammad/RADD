import { Body, Controller, Get, Headers, HttpCode, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import {
  cancelSchema,
  createBookingSchema,
  rescheduleSchema,
  type CreateBookingInput,
} from '@buraidah/contracts';
import { InjectDb } from '../../db/db.module';
import type { Db } from '../../db/schema';
import {
  CurrentUser,
  Public,
  RequestId,
  RequirePermission,
  type AuthUser,
} from '../../common/auth-context';
import { zodBody } from '../../common/zod.pipe';
import { notFound } from '../../common/errors';
import { BookingsService } from './bookings.service';

const consentSchema = z.object({
  documentId: z.string().uuid(),
  channel: z.literal('mobile_app'),
  appVersion: z.string().max(32).optional(),
});

@ApiTags('bookings')
@Controller()
export class BookingsController {
  constructor(
    private readonly bookings: BookingsService,
    @InjectDb() private readonly db: Db,
  ) {}

  @Public()
  @Get('app/config')
  appConfig() {
    return this.bookings.appConfig();
  }

  @Public()
  @Get('consent/documents')
  async consentDocuments() {
    const rows = await this.db
      .selectFrom('consent_documents')
      .select([
        'id',
        'kind',
        'version',
        'title_ar',
        'body_ar',
        'title_en',
        'body_en',
        'effective_at',
      ])
      .where('status', '=', 'approved')
      .orderBy('kind')
      .execute();
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      version: row.version,
      titleAr: row.title_ar,
      bodyAr: row.body_ar,
      titleEn: row.title_en,
      bodyEn: row.body_en,
      effectiveAt: row.effective_at,
    }));
  }

  @Post('consents')
  @HttpCode(201)
  @RequirePermission('consent.read.own')
  async acceptConsent(
    @Body(zodBody(consentSchema)) body: z.infer<typeof consentSchema>,
    @CurrentUser() user: AuthUser,
  ) {
    const document = await this.db
      .selectFrom('consent_documents')
      .select(['id', 'version', 'status'])
      .where('id', '=', body.documentId)
      .executeTakeFirst();
    if (!document || document.status !== 'approved')
      throw notFound('Approved consent document not found');
    const row = await this.db
      .insertInto('consent_records')
      .values({
        user_id: user.id,
        document_id: document.id,
        document_version: document.version,
        channel: body.channel,
        app_version: body.appVersion ?? null,
      })
      .returning(['id', 'accepted_at'])
      .executeTakeFirstOrThrow();
    return { id: row.id, acceptedAt: row.accepted_at, version: document.version };
  }

  @Post('bookings')
  @HttpCode(201)
  @RequirePermission('booking.create')
  create(
    @Body(zodBody(createBookingSchema)) body: CreateBookingInput,
    @CurrentUser() user: AuthUser,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @RequestId() requestId: string,
  ) {
    return this.bookings.create(user, body, idempotencyKey, requestId);
  }

  @Get('bookings')
  @RequirePermission('booking.read.own')
  list(@CurrentUser() user: AuthUser) {
    return this.bookings.listOwn(user.id);
  }

  @Get('bookings/:id')
  @RequirePermission('booking.read.own')
  detail(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.bookings.detailFor(id, user);
  }

  @Get('bookings/:id/cancellation-preview')
  @RequirePermission('booking.cancel.own')
  cancellationPreview(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.bookings.cancelPreview(user, id);
  }

  @Post('bookings/:id/cancel')
  @HttpCode(200)
  @RequirePermission('booking.cancel.own')
  cancel(
    @Param('id') id: string,
    @Body(zodBody(cancelSchema)) body: z.infer<typeof cancelSchema>,
    @CurrentUser() user: AuthUser,
    @RequestId() requestId: string,
  ) {
    return this.bookings.cancel(user, id, body.reason, requestId);
  }

  @Post('bookings/:id/reschedule')
  @HttpCode(200)
  @RequirePermission('booking.reschedule')
  reschedule(
    @Param('id') id: string,
    @Body(zodBody(rescheduleSchema)) body: z.infer<typeof rescheduleSchema>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.bookings.reschedule(user, id, body);
  }
}
