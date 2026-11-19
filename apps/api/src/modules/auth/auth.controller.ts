import { Body, Controller, Get, HttpCode, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import {
  accountDeletionSchema,
  adminLoginSchema,
  otpRequestSchema,
  otpVerifySchema,
  refreshSchema,
} from '@buraidah/contracts';
import { AuthService } from './auth.service';
import {
  Public,
  RequirePermission,
  CurrentUser,
  RequestId,
  type AuthUser,
} from '../../common/auth-context';
import { zodBody } from '../../common/zod.pipe';
import { AppError } from '../../common/errors';

const profileSchema = z.object({
  fullNameAr: z.string().min(2).max(120).optional(),
  fullNameEn: z.string().min(2).max(120).optional(),
  language: z.enum(['ar', 'en']).optional(),
});

const stepUpSchema = z.object({
  email: z.string().email(),
  password: z.string().min(12).max(200),
  totpCode: z.string().regex(/^\d{6}$/),
});

@ApiTags('auth')
@Controller()
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('auth/otp/request')
  @HttpCode(202)
  @ApiOperation({ summary: 'Send a one-time code to a Saudi mobile number' })
  requestOtp(@Body(zodBody(otpRequestSchema)) body: z.infer<typeof otpRequestSchema>) {
    return this.auth.requestOtp(body);
  }

  @Public()
  @Post('auth/otp/verify')
  @HttpCode(200)
  @ApiOperation({ summary: 'Verify a one-time code and start a device-bound session' })
  verifyOtp(@Body(zodBody(otpVerifySchema)) body: z.infer<typeof otpVerifySchema>) {
    return this.auth.verifyOtp(body);
  }

  @Public()
  @Post('auth/refresh')
  @HttpCode(200)
  refresh(@Body(zodBody(refreshSchema)) body: z.infer<typeof refreshSchema>) {
    return this.auth.refresh(body.refreshToken, body.deviceId);
  }

  @Public()
  @Post('auth/admin/login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Password + TOTP sign-in for administrator roles' })
  adminLogin(@Body(zodBody(adminLoginSchema)) body: z.infer<typeof adminLoginSchema>) {
    return this.auth.adminLogin(body);
  }

  @Post('auth/logout')
  @HttpCode(200)
  @RequirePermission('auth.self')
  logout(@CurrentUser() user: AuthUser) {
    return this.auth.logout(user.sessionId, user.id);
  }

  @Post('auth/step-up')
  @HttpCode(200)
  @RequirePermission('auth.self')
  async stepUp(
    @Body(zodBody(stepUpSchema)) body: z.infer<typeof stepUpSchema>,
    @CurrentUser() user: AuthUser,
  ) {
    if (user.role === 'customer' || user.role === 'staff') {
      throw new AppError(403, 'FORBIDDEN', 'Step-up is only available for administrative roles');
    }
    return this.auth.stepUp(body.email, body.password, body.totpCode, user.id);
  }

  @Get('me')
  @RequirePermission('profile.read')
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user.id);
  }

  @Patch('me')
  @RequirePermission('profile.write')
  updateMe(
    @Body(zodBody(profileSchema)) body: z.infer<typeof profileSchema>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.auth.updateProfile(user.id, body);
  }

  @Get('me/consents')
  @RequirePermission('consent.read.own')
  consents(@CurrentUser() user: AuthUser) {
    return this.auth.consentRecords(user.id);
  }

  @Post('me/deletion-request')
  @RequirePermission('account.delete.request')
  requestDeletion(
    @Body(zodBody(accountDeletionSchema)) body: z.infer<typeof accountDeletionSchema>,
    @CurrentUser() user: AuthUser,
    @RequestId() requestId: string,
  ) {
    void requestId;
    return this.auth.requestDeletion(user.id, body.reason);
  }
}
