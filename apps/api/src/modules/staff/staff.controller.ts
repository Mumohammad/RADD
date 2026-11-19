import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { staffEventSchema, staffTransitionSchema } from '@buraidah/contracts';
import { CurrentUser, RequirePermission, type AuthUser } from '../../common/auth-context';
import { zodBody } from '../../common/zod.pipe';
import { StaffService } from './staff.service';

const photoSchema = z.object({ phase: z.enum(['before', 'after', 'damage']) });
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

@ApiTags('staff')
@Controller('staff')
export class StaffController {
  constructor(private readonly staff: StaffService) {}

  @Get('jobs')
  @RequirePermission('staff.jobs.read')
  jobs(@CurrentUser() user: AuthUser, @Query('scope') scope?: string) {
    const normalized = scope === 'today' || scope === 'upcoming' ? scope : 'all';
    return this.staff.jobs(user, normalized);
  }

  @Get('jobs/:id')
  @RequirePermission('staff.jobs.read')
  detail(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.staff.jobDetail(user, id);
  }

  @Post('jobs/:id/transitions')
  @HttpCode(200)
  @RequirePermission('staff.transition')
  transition(
    @Param('id') id: string,
    @Body(zodBody(staffTransitionSchema)) body: z.infer<typeof staffTransitionSchema>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.staff.transition(user, id, body);
  }

  @Post('jobs/:id/checklist/:key')
  @HttpCode(200)
  @RequirePermission('staff.transition')
  checklist(
    @Param('id') id: string,
    @Param('key') key: string,
    @Body(zodBody(z.object({ done: z.boolean() }))) body: { done: boolean },
    @CurrentUser() user: AuthUser,
  ) {
    return this.staff.updateChecklist(user, id, key, body.done);
  }

  @Post('jobs/:id/photos')
  @HttpCode(201)
  @RequirePermission('staff.photo.upload')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_PHOTO_BYTES, files: 1, fields: 4 },
    }),
  )
  photo(
    @Param('id') id: string,
    @Body(zodBody(photoSchema)) body: z.infer<typeof photoSchema>,
    @UploadedFile() file: Express.Multer.File | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    return this.staff.addPhoto(user, id, {
      phase: body.phase,
      file,
    });
  }

  @Post('jobs/:id/events')
  @HttpCode(201)
  @RequirePermission('staff.event.create')
  event(
    @Param('id') id: string,
    @Body(zodBody(staffEventSchema)) body: z.infer<typeof staffEventSchema>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.staff.addEvent(user, id, body);
  }

  @Get('jobs/:id/customer-call')
  @RequirePermission('staff.jobs.read')
  call(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.staff.customerCall(user, id);
  }

  @Get('job-window-settings')
  @RequirePermission('staff.jobs.read')
  windowSettings() {
    return this.staff.jobWindowSettings();
  }
}
