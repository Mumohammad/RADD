import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { type Transaction } from 'kysely';
import type { Role } from '@buraidah/contracts';
import { phoneToE164 } from '@buraidah/contracts';
import type { OtpRequestInput, OtpVerifyInput, AdminLoginInput } from './dto';
import { InjectDb } from '../../db/db.module';
import type { Database, Db } from '../../db/schema';
import { loadConfig } from '../../config';
import { AppError, badRequest, forbidden, unauthorized } from '../../common/errors';
import { writeAudit, enqueueOutbox } from '../../common/audit';
import { logger } from '../../common/logger';
import { TokenService } from './token.service';
import {
  constantTimeEquals,
  hashOtp,
  hashPassword,
  randomOtp,
  sha256,
  verifyPassword,
  verifyTotp,
} from './crypto';

export interface SessionResult {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: {
    id: string;
    role: Role;
    phone: string | null;
    email: string | null;
    displayName: string | null;
  };
}

const ADMIN_ROLES: Role[] = ['administrator', 'dispatcher', 'finance', 'support'];

@Injectable()
export class AuthService {
  private readonly config = loadConfig();
  private readonly loginFailures = new Map<string, { count: number; resetAt: number }>();

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly tokens: TokenService,
  ) {}

  /** Development delivery only. Production refuses to boot with the log adapter. */
  private deliverOtp(phone: string, code: string): void {
    if (!this.config.OTP_LOG_ADAPTER) {
      throw new AppError(503, 'INTERNAL_ERROR', 'No SMS gateway is configured');
    }
    logger.info(
      { phoneLast4: phone.slice(-4), devDelivery: true },
      `development OTP delivery: ${code}`,
    );
  }

  async requestOtp(
    input: OtpRequestInput,
  ): Promise<{ sent: boolean; expiresInSeconds: number; devCode?: string }> {
    const phone = phoneToE164(input.phone);
    if (
      !this.config.isProduction &&
      this.config.allowlist.length > 0 &&
      !this.config.allowlist.includes(phone)
    ) {
      throw forbidden('This phone number is not on the non-production allowlist');
    }

    const last = await this.db
      .selectFrom('otp_challenges')
      .select('created_at')
      .where('phone', '=', phone)
      .orderBy('created_at', 'desc')
      .executeTakeFirst();
    if (
      last &&
      Date.now() - last.created_at.getTime() < this.config.OTP_RESEND_COOLDOWN_SECONDS * 1000
    ) {
      throw new AppError(429, 'OTP_COOLDOWN', 'Please wait before requesting another code');
    }

    const hourly = await this.db
      .selectFrom('otp_challenges')
      .select(({ fn }) => fn.countAll<string>().as('count'))
      .where('created_at', '>', new Date(Date.now() - 60 * 60 * 1000))
      .executeTakeFirst();
    if (Number(hourly?.count ?? 0) >= this.config.OTP_HOURLY_BUDGET) {
      // Global SMS budget tripped: stop sending and raise an operational alert.
      await enqueueOutbox(this.db, {
        eventType: 'alert.otp_budget_exceeded',
        aggregateType: 'system',
        aggregateId: randomUUID(),
        payload: { budget: this.config.OTP_HOURLY_BUDGET, window: '1h' },
        dedupeKey: `otp-budget:${new Date().toISOString().slice(0, 13)}`,
      });
      throw new AppError(
        503,
        'OTP_BUDGET_EXCEEDED',
        'Verification is temporarily unavailable. Contact support.',
      );
    }

    const code = randomOtp();
    const expiresAt = new Date(Date.now() + this.config.OTP_TTL_SECONDS * 1000);
    await this.db
      .insertInto('otp_challenges')
      .values({
        phone,
        code_hash: hashOtp(phone, code, this.config.JWT_ACCESS_SECRET),
        max_attempts: this.config.OTP_MAX_ATTEMPTS,
        expires_at: expiresAt,
      })
      .execute();
    this.deliverOtp(phone, code);

    return {
      sent: true,
      expiresInSeconds: this.config.OTP_TTL_SECONDS,
      ...(this.config.isProduction ? {} : { devCode: code }),
    };
  }

  async verifyOtp(input: OtpVerifyInput): Promise<SessionResult> {
    const phone = phoneToE164(input.phone);
    return this.db.transaction().execute(async (trx) => {
      const challenge = await trx
        .selectFrom('otp_challenges')
        .selectAll()
        .where('phone', '=', phone)
        .where('consumed_at', 'is', null)
        .orderBy('created_at', 'desc')
        .limit(1)
        .forUpdate()
        .executeTakeFirst();
      if (!challenge) throw badRequest('OTP_INVALID', 'Request a new verification code');
      if (challenge.expires_at.getTime() < Date.now())
        throw badRequest('OTP_EXPIRED', 'The code has expired');
      if (challenge.attempts >= challenge.max_attempts) {
        throw new AppError(429, 'OTP_LOCKED', 'Too many attempts. Request a new code.');
      }

      const expected = hashOtp(phone, input.code, this.config.JWT_ACCESS_SECRET);
      if (!constantTimeEquals(expected, challenge.code_hash)) {
        await trx
          .updateTable('otp_challenges')
          .set({ attempts: challenge.attempts + 1 })
          .where('id', '=', challenge.id)
          .execute();
        throw badRequest('OTP_INVALID', 'The code is incorrect');
      }

      await trx
        .updateTable('otp_challenges')
        .set({ consumed_at: new Date() })
        .where('id', '=', challenge.id)
        .execute();

      let user = await trx
        .selectFrom('users')
        .select(['id', 'role', 'phone', 'email', 'status'])
        .where('phone', '=', phone)
        .executeTakeFirst();

      if (!user) {
        user = await trx
          .insertInto('users')
          .values({ phone, role: 'customer', status: 'active' })
          .returning(['id', 'role', 'phone', 'email', 'status'])
          .executeTakeFirstOrThrow();
        await trx.insertInto('customer_profiles').values({ user_id: user.id }).execute();
        await trx.insertInto('notification_preferences').values({ user_id: user.id }).execute();
      }
      if (user.status !== 'active') throw forbidden('Account is not active');

      const session = await this.createSession(
        trx,
        user.id,
        user.role,
        user.phone,
        user.email,
        input.deviceId,
      );
      await writeAudit(trx, {
        actorUserId: user.id,
        actorRole: user.role,
        action: 'auth.otp.login',
        entityType: 'user',
        entityId: user.id,
        metadata: { deviceId: input.deviceId, appVersion: input.appVersion ?? null },
      });
      return session;
    });
  }

  private async createSession(
    trx: Transaction<Database>,
    userId: string,
    role: Role,
    phone: string | null,
    email: string | null,
    deviceId: string,
  ): Promise<SessionResult> {
    const refresh = this.tokens.createRefreshToken();
    const familyId = randomUUID();
    const session = await trx
      .insertInto('sessions')
      .values({
        user_id: userId,
        device_id: deviceId,
        family_id: familyId,
        refresh_token_hash: refresh.hash,
        expires_at: refresh.expiresAt,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const accessToken = this.tokens.signAccess({ userId, role, sessionId: session.id, deviceId });

    let displayName: string | null = null;
    if (role === 'customer') {
      const profile = await trx
        .selectFrom('customer_profiles')
        .select(['full_name_ar'])
        .where('user_id', '=', userId)
        .executeTakeFirst();
      displayName = profile?.full_name_ar ?? null;
    } else {
      const profile = await trx
        .selectFrom('staff_profiles')
        .select(['full_name_ar'])
        .where('user_id', '=', userId)
        .executeTakeFirst();
      displayName = profile?.full_name_ar ?? null;
    }

    return {
      accessToken,
      refreshToken: refresh.token,
      expiresIn: this.config.ACCESS_TOKEN_TTL_SECONDS,
      user: { id: userId, role, phone, email, displayName },
    };
  }

  async refresh(refreshToken: string, deviceId: string): Promise<SessionResult> {
    const hash = sha256(refreshToken);
    return this.db.transaction().execute(async (trx) => {
      const row = await trx
        .selectFrom('sessions')
        .innerJoin('users', 'users.id', 'sessions.user_id')
        .select([
          'sessions.id',
          'sessions.user_id',
          'sessions.family_id',
          'sessions.device_id',
          'sessions.revoked_at',
          'sessions.expires_at',
          'users.role',
          'users.status',
          'users.phone',
          'users.email',
        ])
        .where('sessions.refresh_token_hash', '=', hash)
        .forUpdate()
        .executeTakeFirst();

      if (!row) throw unauthorized('Invalid refresh token');
      if (row.revoked_at) {
        // Reuse of a rotated token: revoke the whole family (MVP-004).
        await trx
          .updateTable('sessions')
          .set({ revoked_at: new Date(), revoked_reason: 'refresh_reuse' })
          .where('family_id', '=', row.family_id)
          .where('revoked_at', 'is', null)
          .execute();
        await writeAudit(trx, {
          actorUserId: row.user_id,
          actorRole: row.role,
          action: 'auth.refresh.reuse_detected',
          entityType: 'session',
          entityId: row.id,
          metadata: { familyId: row.family_id },
        });
        throw unauthorized('Refresh token reuse detected; sessions revoked');
      }
      if (row.device_id !== deviceId) {
        await trx
          .updateTable('sessions')
          .set({ revoked_at: new Date(), revoked_reason: 'device_mismatch' })
          .where('id', '=', row.id)
          .execute();
        throw unauthorized('Refresh token was issued for another device');
      }
      if (row.expires_at.getTime() < Date.now()) throw unauthorized('Session expired');
      if (row.status !== 'active') throw unauthorized('Account is not active');

      const next = this.tokens.createRefreshToken();
      await trx
        .updateTable('sessions')
        .set({ refresh_token_hash: next.hash, last_used_at: new Date() })
        .where('id', '=', row.id)
        .execute();

      const accessToken = this.tokens.signAccess({
        userId: row.user_id,
        role: row.role,
        sessionId: row.id,
        deviceId,
      });
      return {
        accessToken,
        refreshToken: next.token,
        expiresIn: this.config.ACCESS_TOKEN_TTL_SECONDS,
        user: {
          id: row.user_id,
          role: row.role,
          phone: row.phone,
          email: row.email,
          displayName: null,
        },
      };
    });
  }

  async logout(sessionId: string, userId: string): Promise<{ revoked: true }> {
    await this.db
      .updateTable('sessions')
      .set({ revoked_at: new Date(), revoked_reason: 'logout' })
      .where('id', '=', sessionId)
      .where('user_id', '=', userId)
      .execute();
    return { revoked: true };
  }

  async adminLogin(input: AdminLoginInput): Promise<SessionResult> {
    const failures = this.loginFailures.get(input.email);
    if (failures && failures.resetAt > Date.now() && failures.count >= 5) {
      throw new AppError(429, 'RATE_LIMITED', 'Too many failed sign-in attempts');
    }
    const user = await this.db
      .selectFrom('users')
      .select(['id', 'role', 'phone', 'email', 'status', 'password_hash', 'totp_secret'])
      .where('email', '=', input.email.toLowerCase())
      .executeTakeFirst();

    const genericFailure = () => {
      const current = this.loginFailures.get(input.email) ?? {
        count: 0,
        resetAt: Date.now() + 15 * 60_000,
      };
      this.loginFailures.set(input.email, { count: current.count + 1, resetAt: current.resetAt });
      return unauthorized('Invalid credentials or verification code');
    };

    if (!user || !user.password_hash || !user.totp_secret) throw genericFailure();
    if (!ADMIN_ROLES.includes(user.role) || user.status !== 'active') throw genericFailure();
    if (!(await verifyPassword(input.password, user.password_hash))) throw genericFailure();
    if (!verifyTotp(user.totp_secret, input.totpCode)) throw genericFailure();

    this.loginFailures.delete(input.email);
    return this.db.transaction().execute(async (trx) => {
      const session = await this.createSession(
        trx,
        user.id,
        user.role,
        user.phone,
        user.email,
        input.deviceId,
      );
      await writeAudit(trx, {
        actorUserId: user.id,
        actorRole: user.role,
        action: 'auth.admin.login',
        entityType: 'user',
        entityId: user.id,
        metadata: { deviceId: input.deviceId },
      });
      return session;
    });
  }

  /** Re-verification for financial actions and settings changes (MVP-006). */
  async stepUp(
    email: string,
    password: string,
    totpCode: string,
    actorId: string,
  ): Promise<{ stepUpToken: string; expiresIn: number }> {
    const user = await this.db
      .selectFrom('users')
      .select(['id', 'role', 'status', 'password_hash', 'totp_secret'])
      .where('email', '=', email.toLowerCase())
      .executeTakeFirst();
    if (!user || user.id !== actorId) throw unauthorized('Step-up requires the signed-in account');
    if (!user.password_hash || !user.totp_secret) throw unauthorized('Account cannot step up');
    if (user.status !== 'active') throw unauthorized('Account is not active');
    if (
      !(await verifyPassword(password, user.password_hash)) ||
      !verifyTotp(user.totp_secret, totpCode)
    ) {
      throw unauthorized('Invalid credentials or verification code');
    }
    await writeAudit(this.db, {
      actorUserId: user.id,
      actorRole: user.role,
      action: 'auth.step_up',
      entityType: 'user',
      entityId: user.id,
    });
    return {
      stepUpToken: this.tokens.signStepUp(user.id, user.role),
      expiresIn: this.config.STEP_UP_TTL_SECONDS,
    };
  }

  async updateProfile(
    userId: string,
    input: { fullNameAr?: string; fullNameEn?: string; language?: 'ar' | 'en' },
  ) {
    await this.db
      .updateTable('customer_profiles')
      .set({
        ...(input.fullNameAr === undefined ? {} : { full_name_ar: input.fullNameAr }),
        ...(input.fullNameEn === undefined ? {} : { full_name_en: input.fullNameEn }),
        ...(input.language === undefined ? {} : { preferred_language: input.language }),
      })
      .where('user_id', '=', userId)
      .execute();
    return this.me(userId);
  }

  async me(userId: string) {
    const user = await this.db
      .selectFrom('users')
      .leftJoin('customer_profiles', 'customer_profiles.user_id', 'users.id')
      .leftJoin('staff_profiles', 'staff_profiles.user_id', 'users.id')
      .select([
        'users.id',
        'users.role',
        'users.phone',
        'users.email',
        'users.status',
        'users.created_at',
        'customer_profiles.full_name_ar',
        'customer_profiles.preferred_language',
        'staff_profiles.employee_code',
      ])
      .where('users.id', '=', userId)
      .executeTakeFirst();
    if (!user) throw unauthorized();
    const prefs = await this.db
      .selectFrom('notification_preferences')
      .selectAll()
      .where('user_id', '=', userId)
      .executeTakeFirst();
    return {
      id: user.id,
      role: user.role,
      phone: user.phone,
      email: user.email,
      status: user.status,
      fullNameAr: user.full_name_ar,
      preferredLanguage: user.preferred_language ?? 'ar',
      employeeCode: user.employee_code,
      createdAt: user.created_at,
      notificationPreferences: prefs
        ? {
            pushEnabled: prefs.push_enabled,
            smsFallbackEnabled: prefs.sms_fallback_enabled,
            marketingEnabled: prefs.marketing_enabled,
          }
        : null,
    };
  }

  async consentRecords(userId: string) {
    const rows = await this.db
      .selectFrom('consent_records')
      .innerJoin('consent_documents', 'consent_documents.id', 'consent_records.document_id')
      .select([
        'consent_documents.kind',
        'consent_records.document_version',
        'consent_records.accepted_at',
        'consent_records.channel',
        'consent_records.app_version',
      ])
      .where('consent_records.user_id', '=', userId)
      .orderBy('consent_records.accepted_at', 'desc')
      .execute();
    return rows;
  }

  async requestDeletion(userId: string, reason?: string) {
    const active = await this.db
      .selectFrom('bookings')
      .select('id')
      .where('customer_id', '=', userId)
      .where('status', 'in', [
        'awaiting_payment',
        'confirmed',
        'assigned',
        'en_route',
        'arrived',
        'in_progress',
        'issue_reported',
        'refund_pending',
      ])
      .executeTakeFirst();
    const pendingRefund = await this.db
      .selectFrom('refunds')
      .innerJoin('bookings', 'bookings.id', 'refunds.booking_id')
      .select('refunds.id')
      .where('bookings.customer_id', '=', userId)
      .where('refunds.status', 'in', ['requested', 'approved', 'processing'])
      .executeTakeFirst();

    const blockReason = active
      ? 'An active booking must finish or be cancelled first'
      : pendingRefund
        ? 'A pending refund must settle first'
        : null;

    const request = await this.db
      .insertInto('data_deletion_requests')
      .values({
        user_id: userId,
        status: blockReason ? 'blocked' : 'scheduled',
        reason: reason ?? null,
        block_reason: blockReason,
        scheduled_for: blockReason ? null : new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
      })
      .returning(['id', 'status', 'scheduled_for', 'block_reason'])
      .executeTakeFirstOrThrow();

    await writeAudit(this.db, {
      actorUserId: userId,
      actorRole: 'customer',
      action: 'privacy.deletion_requested',
      entityType: 'data_deletion_request',
      entityId: request.id,
      metadata: { status: request.status, blocked: Boolean(blockReason) },
    });
    return {
      id: request.id,
      status: request.status,
      scheduledFor: request.scheduled_for,
      blockReason: request.block_reason,
      noteAr:
        'يحتفظ النظام بالسجلات المالية المطلوبة نظاماً، ويتم إخفاء الهوية بعد فترة السماح. يحتاج هذا الإجراء إلى مراجعة الشؤون القانونية.',
    };
  }

  async ensureSeedPassword(password: string): Promise<string> {
    return hashPassword(password);
  }

  async diagnostics(): Promise<{ otpLast24h: number }> {
    const row = await this.db
      .selectFrom('otp_challenges')
      .select(({ fn }) => fn.countAll<string>().as('count'))
      .where('created_at', '>', new Date(Date.now() - 24 * 60 * 60 * 1000))
      .executeTakeFirst();
    return { otpLast24h: Number(row?.count ?? 0) };
  }
}
