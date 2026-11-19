import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { createQuoteSchema, quoteResponseSchema, type CreateQuoteInput } from '@buraidah/contracts';
import { CurrentUser, RequirePermission, type AuthUser } from '../../common/auth-context';
import { zodBody } from '../../common/zod.pipe';
import { QuotesService } from './quotes.service';

@ApiTags('quotes')
@Controller()
export class QuotesController {
  constructor(private readonly quotes: QuotesService) {}

  @Post('admin/quotes')
  @HttpCode(201)
  @RequirePermission('quote.create')
  create(@Body(zodBody(createQuoteSchema)) body: CreateQuoteInput, @CurrentUser() user: AuthUser) {
    return this.quotes.create(user, body);
  }

  @Post('admin/quotes/:id/send')
  @HttpCode(200)
  @RequirePermission('quote.create')
  send(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.quotes.send(user, id);
  }

  @Get('bookings/:id/quotes')
  @RequirePermission('quote.read')
  list(@Param('id') bookingId: string, @CurrentUser() user: AuthUser) {
    return this.quotes.listForBooking(user, bookingId);
  }

  @Post('quotes/:id/respond')
  @HttpCode(200)
  @RequirePermission('quote.accept')
  respond(
    @Param('id') id: string,
    @Body(zodBody(quoteResponseSchema)) body: z.infer<typeof quoteResponseSchema>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.quotes.respond(user, id, body);
  }
}
