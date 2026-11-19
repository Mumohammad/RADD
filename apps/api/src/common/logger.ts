import { Injectable, type LoggerService } from '@nestjs/common';
import pino, { type Logger } from 'pino';
import type { NextFunction, Request, Response } from 'express';
import { loadConfig } from '../config';
import { observeHttpRequest, routeTemplate } from './metrics';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      id?: string;
    }
  }
}

/** Structured logs with personal data and secrets redacted. */
export const logger: Logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  base: { service: 'buraidah-api' },
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers["x-step-up-token"]',
      'password',
      'passwordHash',
      'token',
      'accessToken',
      'refreshToken',
      'otp',
      'code',
      'authorization',
      'phone',
      'customerPhone',
      'cardNumber',
      'cvv',
    ],
    censor: '[redacted]',
  },
  timestamp: pino.stdTimeFunctions.isoTime,
});

@Injectable()
export class AppLogger implements LoggerService {
  log(message: unknown, context?: string): void {
    logger.info({ context }, String(message));
  }
  error(message: unknown, stack?: string, context?: string): void {
    logger.error({ context, stack }, String(message));
  }
  warn(message: unknown, context?: string): void {
    logger.warn({ context }, String(message));
  }
  debug(message: unknown, context?: string): void {
    logger.debug({ context }, String(message));
  }
  verbose(message: unknown, context?: string): void {
    logger.trace({ context }, String(message));
  }
}

export function attachRequestId(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header('x-request-id');
  const id = incoming && /^[A-Za-z0-9._-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID();
  req.id = id;
  res.setHeader('X-Request-Id', id);
  next();
}

/** Access log carries no body and no query string values that could hold phone numbers. */
export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - started) / 1_000_000;
    const path = req.path;
    observeHttpRequest(req.method, routeTemplate(req), res.statusCode, durationMs / 1_000);
    logger.info(
      {
        requestId: req.id,
        method: req.method,
        path,
        status: res.statusCode,
        durationMs: Math.round(durationMs),
        userId: (req as Request & { user?: { id: string } }).user?.id,
      },
      'request',
    );
  });
  next();
}

/** Fixed-window in-memory rate limiter. Single instance for MVP; move to Redis at scale. */
export class RateLimiter {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();
  private lastSweep = Date.now();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  // Arrow property: Express calls this unbound, so `this` must be lexical.
  middleware = (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    if (now - this.lastSweep > 60_000) {
      for (const [key, bucket] of this.buckets) {
        if (bucket.resetAt < now) this.buckets.delete(key);
      }
      this.lastSweep = now;
    }
    const key = `${req.ip ?? 'unknown'}:${req.method}:${req.path}`;
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt < now) {
      this.buckets.set(key, { count: 1, resetAt: now + this.windowMs });
      next();
      return;
    }
    bucket.count += 1;
    if (bucket.count > this.limit) {
      res.setHeader('Retry-After', Math.ceil((bucket.resetAt - now) / 1000));
      res.status(429).json({
        type: 'https://buraidah.example/problems/rate-limited',
        title: 'rate limited',
        status: 429,
        code: 'RATE_LIMITED',
        detail: 'Too many requests. Try again shortly.',
        requestId: req.id,
      });
      return;
    }
    next();
  };
}

/** Guards against accidentally enabling the demo adapter outside local/test. */
export function assertDemoAdapterAllowed(): void {
  const config = loadConfig();
  if (config.isProduction && config.PAYMENT_PROVIDER === 'demo') {
    throw new Error('Demo payment provider refused to start in production');
  }
}
