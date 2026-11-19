import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import {
  assignSchema,
  cancelSchema,
  featureFlagSchema,
  rescheduleSchema,
  settingsUpdateSchema,
  transitionSchema,
} from '@buraidah/contracts';
import {
  CurrentUser,
  RequestId,
  RequirePermission,
  RequireStepUp,
  type AuthUser,
} from '../../common/auth-context';
import { zodBody } from '../../common/zod.pipe';
import { AdminService } from './admin.service';

const moderationSchema = z.object({ status: z.enum(['published', 'rejected']) });
const availabilitySchema = z.object({
  slots: z
    .array(z.object({ startsAt: z.string().datetime(), endsAt: z.string().datetime() }))
    .min(1)
    .max(30),
});
const crewSchema = z.object({
  nameAr: z.string().min(2).max(120),
  zoneId: z.string().uuid(),
  vehicleId: z.string().uuid().optional(),
  skills: z.array(z.string().min(1).max(40)).max(20),
  staffIds: z.array(z.string().uuid()).min(1).max(8),
});

@ApiTags('admin')
@Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('overview')
  @RequirePermission('booking.read.all')
  overview() {
    return this.admin.overview();
  }

  @Get('metrics')
  @RequirePermission('metrics.read')
  metrics() {
    return this.admin.metrics();
  }

  @Get('bookings')
  @RequirePermission('booking.read.all')
  bookings(@CurrentUser() actor: AuthUser, @Query() query: Record<string, string>) {
    return this.admin.listBookings(actor, {
      ...(query.status ? { status: query.status } : {}),
      ...(query.from ? { from: query.from } : {}),
      ...(query.to ? { to: query.to } : {}),
      ...(query.q ? { q: query.q } : {}),
      ...(query.zoneId ? { zoneId: query.zoneId } : {}),
      ...(query.limit ? { limit: Number(query.limit) } : {}),
    });
  }

  @Get('bookings/:id')
  @RequirePermission('booking.read.all')
  booking(@Param('id') id: string, @CurrentUser() actor: AuthUser) {
    return this.admin.detail(actor, id);
  }

  @Post('bookings/:id/assign')
  @HttpCode(200)
  @RequirePermission('booking.assign')
  assign(
    @Param('id') id: string,
    @Body(zodBody(assignSchema)) body: z.infer<typeof assignSchema>,
    @CurrentUser() actor: AuthUser,
    @RequestId() requestId: string,
  ) {
    return this.admin.assign(actor, id, body, requestId);
  }

  @Post('bookings/:id/unassign')
  @HttpCode(200)
  @RequirePermission('booking.assign')
  unassign(
    @Param('id') id: string,
    @Body(zodBody(cancelSchema)) body: z.infer<typeof cancelSchema>,
    @CurrentUser() actor: AuthUser,
    @RequestId() requestId: string,
  ) {
    return this.admin.unassign(actor, id, body.reason, requestId);
  }

  @Post('bookings/:id/transition')
  @HttpCode(200)
  @RequirePermission('booking.transition')
  transition(
    @Param('id') id: string,
    @Body(zodBody(transitionSchema)) body: z.infer<typeof transitionSchema>,
    @CurrentUser() actor: AuthUser,
    @RequestId() requestId: string,
  ) {
    return this.admin.transitionBooking(actor, id, body.to, body.reason, requestId);
  }

  @Post('bookings/:id/cancel')
  @HttpCode(200)
  @RequirePermission('booking.cancel.any')
  cancel(
    @Param('id') id: string,
    @Body(zodBody(cancelSchema)) body: z.infer<typeof cancelSchema>,
    @CurrentUser() actor: AuthUser,
    @RequestId() requestId: string,
  ) {
    return this.admin.cancelBooking(actor, id, body.reason, requestId);
  }

  @Post('bookings/:id/reschedule')
  @HttpCode(200)
  @RequirePermission('booking.reschedule')
  reschedule(
    @Param('id') id: string,
    @Body(zodBody(rescheduleSchema)) body: z.infer<typeof rescheduleSchema>,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.admin.dispatcherReschedule(actor, id, body);
  }

  @Get('dispatch/queues')
  @RequirePermission('dispatch.read')
  queues(@CurrentUser() actor: AuthUser) {
    return this.admin.queues(actor);
  }

  @Get('dispatch/suggestions')
  @RequirePermission('dispatch.read')
  suggestions(@Query('bookingId') bookingId: string, @CurrentUser() actor: AuthUser) {
    return this.admin.suggestions(actor, bookingId);
  }

  @Get('crews')
  @RequirePermission('dispatch.read')
  crews() {
    return this.admin.crews();
  }

  @Post('crews')
  @HttpCode(201)
  @RequirePermission('crews.write')
  createCrew(
    @Body(zodBody(crewSchema)) body: z.infer<typeof crewSchema>,
    @CurrentUser() actor: AuthUser,
    @RequestId() requestId: string,
  ) {
    return this.admin.createCrew(actor, body, requestId);
  }

  @Post('crews/:id/availability')
  @HttpCode(201)
  @RequirePermission('crews.write')
  availability(
    @Param('id') crewId: string,
    @Body(zodBody(availabilitySchema)) body: z.infer<typeof availabilitySchema>,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.admin.addAvailability(actor, crewId, body.slots);
  }

  @Get('staff')
  @RequirePermission('dispatch.read')
  staff() {
    return this.admin.staff();
  }

  @Get('audit-logs')
  @RequirePermission('audit.read')
  audit(@Query('limit') limit?: string) {
    return this.admin.auditLogs(limit ? Number(limit) : 100);
  }

  @Get('settings')
  @RequirePermission('settings.read')
  settings() {
    return this.admin.settingsView();
  }

  @Patch('settings')
  @RequireStepUp()
  @RequirePermission('settings.write')
  updateSetting(
    @Body(zodBody(settingsUpdateSchema)) body: z.infer<typeof settingsUpdateSchema>,
    @CurrentUser() actor: AuthUser,
    @RequestId() requestId: string,
  ) {
    return this.admin.updateSetting(actor, body.key, body.value, body.reason, requestId);
  }

  @Patch('feature-flags')
  @RequireStepUp()
  @RequirePermission('featureflag.write')
  updateFlag(
    @Body(zodBody(featureFlagSchema)) body: z.infer<typeof featureFlagSchema>,
    @CurrentUser() actor: AuthUser,
    @RequestId() requestId: string,
  ) {
    return this.admin.updateFlag(actor, body.key, body.enabled, body.reason, requestId);
  }

  @Get('reviews')
  @RequirePermission('review.moderate')
  reviews() {
    return this.admin.reviewQueue();
  }

  @Post('reviews/:id/moderate')
  @HttpCode(200)
  @RequirePermission('review.moderate')
  moderate(
    @Param('id') id: string,
    @Body(zodBody(moderationSchema)) body: z.infer<typeof moderationSchema>,
    @CurrentUser() actor: AuthUser,
    @RequestId() requestId: string,
  ) {
    return this.admin.moderateReview(actor, id, body.status, requestId);
  }
}
