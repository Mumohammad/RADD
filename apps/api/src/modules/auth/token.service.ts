import { Injectable } from '@nestjs/common';
import jwt from 'jsonwebtoken';
import { loadConfig } from '../../config';
import type { Role } from '@buraidah/contracts';
import { randomToken, sha256 } from './crypto';

export interface AccessTokenClaims {
  sub: string;
  role: Role;
  sid: string;
  deviceId: string;
  purpose: 'access';
}

export interface StepUpClaims {
  sub: string;
  role: Role;
  purpose: 'step_up';
  iat: number;
  exp: number;
}

@Injectable()
export class TokenService {
  private readonly config = loadConfig();

  signAccess(input: { userId: string; role: Role; sessionId: string; deviceId: string }): string {
    return jwt.sign(
      { role: input.role, sid: input.sessionId, deviceId: input.deviceId, purpose: 'access' },
      this.config.JWT_ACCESS_SECRET,
      {
        subject: input.userId,
        expiresIn: this.config.ACCESS_TOKEN_TTL_SECONDS,
        algorithm: 'HS256',
      },
    );
  }

  signStepUp(userId: string, role: Role): string {
    return jwt.sign({ role, purpose: 'step_up' }, this.config.JWT_ACCESS_SECRET, {
      subject: userId,
      expiresIn: this.config.STEP_UP_TTL_SECONDS,
      algorithm: 'HS256',
    });
  }

  verifyAccess(token: string): AccessTokenClaims | null {
    try {
      const payload = jwt.verify(token, this.config.JWT_ACCESS_SECRET, { algorithms: ['HS256'] });
      if (typeof payload === 'string' || payload.purpose !== 'access') return null;
      if (!payload.sub || typeof payload.sid !== 'string' || typeof payload.deviceId !== 'string')
        return null;
      return {
        sub: payload.sub,
        role: payload.role as Role,
        sid: payload.sid,
        deviceId: payload.deviceId,
        purpose: 'access',
      };
    } catch {
      return null;
    }
  }

  verifyStepUp(token: string): StepUpClaims | null {
    try {
      const payload = jwt.verify(token, this.config.JWT_ACCESS_SECRET, { algorithms: ['HS256'] });
      if (typeof payload === 'string' || payload.purpose !== 'step_up') return null;
      if (!payload.sub) return null;
      return {
        sub: payload.sub,
        role: payload.role as Role,
        purpose: 'step_up',
        iat: payload.iat ?? 0,
        exp: payload.exp ?? 0,
      };
    } catch {
      return null;
    }
  }

  createRefreshToken(): { token: string; hash: string; expiresAt: Date } {
    const token = randomToken(48);
    return {
      token,
      hash: sha256(token),
      expiresAt: new Date(Date.now() + this.config.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000),
    };
  }
}
