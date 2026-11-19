import { type CanActivate, type ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { hasPermission, type Permission } from '@buraidah/contracts';
import { sql } from 'kysely';
import { InjectDb } from '../db/db.module';
import type { Db } from '../db/schema';
import { TokenService } from '../modules/auth/token.service';
import { IS_PUBLIC_KEY, PERMISSION_KEY, STEP_UP_KEY, type AuthedRequest } from './auth-context';
import { forbidden, unauthorized } from './errors';

@Injectable()
export class AuthGuard implements CanActivate {
  private readonly logger = new Logger(AuthGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    @InjectDb() private readonly db: Db,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthedRequest>();
    const handlers = [context.getHandler(), context.getClass()];
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, handlers) ?? false;
    if (isPublic) return true;

    const permission = this.reflector.getAllAndOverride<Permission | undefined>(
      PERMISSION_KEY,
      handlers,
    );
    if (!permission) {
      // Fail closed: an undeclared route is a bug, never an open door (MVP-135).
      this.logger.error(`Route ${request.method} ${request.path} has no permission metadata`);
      throw forbidden('Route is not authorized');
    }

    const header = request.header('authorization');
    if (!header?.startsWith('Bearer ')) throw unauthorized();
    const claims = this.tokens.verifyAccess(header.slice(7));
    if (!claims) throw unauthorized('Invalid or expired access token');

    const row = await this.db
      .selectFrom('sessions')
      .innerJoin('users', 'users.id', 'sessions.user_id')
      .select([
        'sessions.id as session_id',
        'sessions.device_id',
        'sessions.revoked_at',
        'sessions.expires_at',
        'users.id as user_id',
        'users.role',
        'users.status',
        'users.phone',
        'users.email',
      ])
      .where('sessions.id', '=', claims.sid)
      .where('sessions.user_id', '=', claims.sub)
      .executeTakeFirst();

    if (!row || row.revoked_at || row.expires_at.getTime() < Date.now()) {
      throw unauthorized('Session is no longer valid');
    }
    if (row.device_id !== claims.deviceId)
      throw unauthorized('Token was issued for another device');
    if (row.status !== 'active') throw unauthorized('Account is not active');
    if (row.role !== claims.role) {
      // Role or assignment changed: revoke the session immediately (MVP-007).
      await this.db
        .updateTable('sessions')
        .set({ revoked_at: new Date(), revoked_reason: 'role_changed' })
        .where('id', '=', claims.sid)
        .execute();
      throw unauthorized('Session revoked because the account role changed');
    }
    if (!hasPermission(row.role, permission)) {
      throw forbidden('Your role does not have this permission');
    }

    const stepUpRequired =
      this.reflector.getAllAndOverride<boolean>(STEP_UP_KEY, handlers) ?? false;
    if (stepUpRequired) {
      const token = request.header('x-step-up-token');
      if (!token) throw forbidden('Step-up authentication is required for this action');
      const stepUp = this.tokens.verifyStepUp(token);
      if (!stepUp || stepUp.sub !== row.user_id || stepUp.role !== row.role) {
        throw forbidden('Step-up token is invalid or expired');
      }
    }

    request.user = {
      id: row.user_id,
      role: row.role,
      phone: row.phone,
      email: row.email,
      sessionId: row.session_id,
      deviceId: row.device_id,
    };
    return true;
  }
}

/** Health/readiness are checked separately, not through the auth guard. */
export const assertDbReady = async (db: Db): Promise<boolean> => {
  try {
    await sql`select 1 as ok`.execute(db);
    return true;
  } catch {
    return false;
  }
};
