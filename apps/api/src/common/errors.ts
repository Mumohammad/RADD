import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { Response } from 'express';
import { logger } from './logger';

export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'ILLEGAL_TRANSITION'
  | 'ACTOR_NOT_ALLOWED'
  | 'REASON_REQUIRED'
  | 'PRICE_CHANGED'
  | 'SLOT_UNAVAILABLE'
  | 'ADDRESS_OUT_OF_ZONE'
  | 'PAYMENT_MISMATCH'
  | 'IDEMPOTENCY_KEY_REUSED'
  | 'RATE_LIMITED'
  | 'OTP_COOLDOWN'
  | 'OTP_INVALID'
  | 'OTP_EXPIRED'
  | 'OTP_LOCKED'
  | 'OTP_BUDGET_EXCEEDED'
  | 'PHONE_NOT_ALLOWLISTED'
  | 'KILL_SWITCH_ACTIVE'
  | 'STEP_UP_REQUIRED'
  | 'REFUND_EXCEEDS_CAPTURED'
  | 'REFUND_SELF_APPROVAL'
  | 'ACCOUNT_DELETION_BLOCKED'
  | 'INVALID_WEBHOOK_SIGNATURE'
  | 'INTERNAL_ERROR';

export class AppError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly details?: unknown;

  constructor(status: number, code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (code: ErrorCode, message: string, details?: unknown) =>
  new AppError(HttpStatus.BAD_REQUEST, code, message, details);
export const unauthorized = (message = 'Authentication required') =>
  new AppError(HttpStatus.UNAUTHORIZED, 'UNAUTHENTICATED', message);
export const forbidden = (message = 'Not allowed') =>
  new AppError(HttpStatus.FORBIDDEN, 'FORBIDDEN', message);
export const notFound = (message = 'Not found') =>
  new AppError(HttpStatus.NOT_FOUND, 'NOT_FOUND', message);
export const conflict = (code: ErrorCode, message: string, details?: unknown) =>
  new AppError(HttpStatus.CONFLICT, code, message, details);
export const unprocessable = (code: ErrorCode, message: string, details?: unknown) =>
  new AppError(HttpStatus.UNPROCESSABLE_ENTITY, code, message, details);

@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const request = host
      .switchToHttp()
      .getRequest<{ id?: string; url?: string; method?: string }>();
    const requestId = request.id ?? 'unknown';

    if (exception instanceof AppError) {
      response.status(exception.status).json({
        type: `https://buraidah.example/problems/${exception.code.toLowerCase()}`,
        title: exception.code.replaceAll('_', ' ').toLowerCase(),
        status: exception.status,
        code: exception.code,
        detail: exception.message,
        ...(exception.details === undefined ? {} : { errors: exception.details }),
        instance: request.url,
        requestId,
      });
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      response.status(status).json({
        type: `https://buraidah.example/problems/http-${status}`,
        title: exception.name,
        status,
        code: status === 404 ? 'NOT_FOUND' : 'VALIDATION_ERROR',
        detail: typeof body === 'string' ? body : 'Request failed',
        instance: request.url,
        requestId,
      });
      return;
    }

    logger.error(
      { err: exception, requestId, path: request.url, method: request.method },
      'unhandled error',
    );
    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      type: 'https://buraidah.example/problems/internal',
      title: 'Internal error',
      status: 500,
      code: 'INTERNAL_ERROR',
      detail: 'An unexpected error occurred. Quote the request id when contacting support.',
      instance: request.url,
      requestId,
    });
  }
}
