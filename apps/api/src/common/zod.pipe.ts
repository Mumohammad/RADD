import type { PipeTransform } from '@nestjs/common';
import { Injectable } from '@nestjs/common';
import type { ZodSchema } from 'zod';
import { AppError } from './errors';

/** Validate a request body against the shared schema; errors are field-addressed. */
export function zodBody<T>(schema: ZodSchema<T>): PipeTransform {
  @Injectable()
  class ZodBodyPipe implements PipeTransform {
    transform(value: unknown): T {
      const parsed = schema.safeParse(value);
      if (!parsed.success) {
        throw new AppError(
          422,
          'VALIDATION_ERROR',
          'Request validation failed',
          parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        );
      }
      return parsed.data;
    }
  }
  return new ZodBodyPipe();
}
