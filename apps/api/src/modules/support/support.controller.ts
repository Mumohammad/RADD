import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import {
  reviewSchema,
  supportTicketSchema,
  type ReviewInput,
  type SupportTicketInput,
} from '@buraidah/contracts';
import { CurrentUser, RequirePermission, type AuthUser } from '../../common/auth-context';
import { zodBody } from '../../common/zod.pipe';
import { SupportService } from './support.service';

const messageSchema = z.object({ body: z.string().min(1).max(4000) });
const statusSchema = z.object({ status: z.enum(['resolved', 'closed']) });
const prefsSchema = z.object({
  pushEnabled: z.boolean().optional(),
  smsFallbackEnabled: z.boolean().optional(),
  marketingEnabled: z.boolean().optional(),
});

@ApiTags('support')
@Controller()
export class SupportController {
  constructor(private readonly support: SupportService) {}

  @Post('support/tickets')
  @HttpCode(201)
  @RequirePermission('ticket.write')
  create(
    @Body(zodBody(supportTicketSchema)) body: SupportTicketInput,
    @CurrentUser() user: AuthUser,
  ) {
    return this.support.createTicket(user, body);
  }

  @Get('support/tickets')
  @RequirePermission('ticket.read.own')
  listOwn(@CurrentUser() user: AuthUser) {
    return this.support.listOwn(user.id);
  }

  @Get('support/tickets/:id/messages')
  @RequirePermission('ticket.read.own')
  messages(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.support.messages(user, id);
  }

  @Post('support/tickets/:id/messages')
  @HttpCode(201)
  @RequirePermission('ticket.write')
  async message(
    @Param('id') id: string,
    @Body(zodBody(messageSchema)) body: z.infer<typeof messageSchema>,
    @CurrentUser() user: AuthUser,
  ) {
    await this.support.addMessage(user, id, body.body);
    return { added: true };
  }

  @Get('admin/support/tickets')
  @RequirePermission('ticket.read.all')
  adminList(@Query('status') status?: string) {
    return this.support.adminList(status);
  }

  @Post('admin/support/tickets/:id/messages')
  @HttpCode(201)
  @RequirePermission('ticket.write')
  async adminMessage(
    @Param('id') id: string,
    @Body(zodBody(messageSchema)) body: z.infer<typeof messageSchema>,
    @CurrentUser() user: AuthUser,
  ) {
    await this.support.addMessage(user, id, body.body);
    return { added: true };
  }

  @Patch('admin/support/tickets/:id/status')
  @RequirePermission('ticket.write')
  close(
    @Param('id') id: string,
    @Body(zodBody(statusSchema)) body: z.infer<typeof statusSchema>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.support.closeTicket(user, id, body.status);
  }

  @Post('reviews')
  @HttpCode(201)
  @RequirePermission('review.write')
  review(@Body(zodBody(reviewSchema)) body: ReviewInput, @CurrentUser() user: AuthUser) {
    return this.support.createReview(user, body);
  }

  @Get('me/notification-preferences')
  @RequirePermission('notification.prefs.write')
  prefs(@CurrentUser() user: AuthUser) {
    return this.support.preferences(user.id);
  }

  @Patch('me/notification-preferences')
  @RequirePermission('notification.prefs.write')
  updatePrefs(
    @Body(zodBody(prefsSchema)) body: z.infer<typeof prefsSchema>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.support.updatePreferences(user.id, body);
  }
}
