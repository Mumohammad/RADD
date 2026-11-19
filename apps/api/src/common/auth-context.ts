import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Permission, Role } from '@buraidah/contracts';
import type { Request } from 'express';

export const IS_PUBLIC_KEY = 'route:public';
export const PERMISSION_KEY = 'route:permission';
export const STEP_UP_KEY = 'route:step_up';

export interface AuthUser {
  id: string;
  role: Role;
  phone: string | null;
  email: string | null;
  sessionId: string;
  deviceId: string;
  stepUpAt?: number;
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
  id?: string;
}

export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC_KEY, true);
export const RequirePermission = (permission: Permission): MethodDecorator =>
  SetMetadata(PERMISSION_KEY, permission);
/** Financial and control-plane actions need a recent step-up token (MVP-006). */
export const RequireStepUp = (): MethodDecorator => SetMetadata(STEP_UP_KEY, true);

export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthUser => {
    const request = context.switchToHttp().getRequest<AuthedRequest>();
    if (!request.user) throw new Error('CurrentUser used on a public route');
    return request.user;
  },
);

export const RequestId = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string => {
    return context.switchToHttp().getRequest<AuthedRequest>().id ?? 'unknown';
  },
);
