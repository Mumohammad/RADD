import { Body, Controller, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { pricingPreviewSchema, type PricingPreviewInput } from '@buraidah/contracts';
import { CurrentUser, RequirePermission, type AuthUser } from '../../common/auth-context';
import { zodBody } from '../../common/zod.pipe';
import { PricingService } from './pricing.service';

@ApiTags('pricing')
@Controller()
export class PricingController {
  constructor(private readonly pricing: PricingService) {}

  @Post('pricing/preview')
  @RequirePermission('pricing.preview')
  preview(
    @Body(zodBody(pricingPreviewSchema)) body: PricingPreviewInput,
    @CurrentUser() user: AuthUser,
  ) {
    return this.pricing.preview(user.id, body);
  }
}
