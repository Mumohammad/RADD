import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { slotHoldSchema } from '@buraidah/contracts';
import { CurrentUser, RequirePermission, type AuthUser } from '../../common/auth-context';
import { zodBody } from '../../common/zod.pipe';
import { AvailabilityService } from './availability.service';

const querySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  serviceId: z.string().uuid(),
  addressId: z.string().uuid(),
});

@ApiTags('availability')
@Controller()
export class AvailabilityController {
  constructor(private readonly availability: AvailabilityService) {}

  @Get('availability')
  @RequirePermission('availability.read')
  slots(@Query() query: Record<string, string>, @CurrentUser() user: AuthUser) {
    const parsed = querySchema.parse(query);
    return this.availability.availability(user.id, parsed);
  }

  @Post('slot-holds')
  @RequirePermission('booking.create')
  hold(
    @Body(zodBody(slotHoldSchema)) body: z.infer<typeof slotHoldSchema>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.availability.createHold(user.id, {
      addressId: body.addressId,
      slotStart: body.slotStart,
      durationMinutes: body.durationMinutes,
    });
  }
}
