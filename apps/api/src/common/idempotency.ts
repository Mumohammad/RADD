import type { Db } from '../db/schema';
import type { Executor } from './audit';
import { AppError, conflict } from './errors';
import { sha256 } from '../modules/auth/crypto';

export interface IdempotencyContext {
  userId: string;
  endpoint: string;
  key: string;
  requestHash: string;
}

export function requireIdempotencyKey(headerValue: string | undefined): string {
  if (!headerValue || headerValue.length < 8 || headerValue.length > 200) {
    throw new AppError(
      422,
      'VALIDATION_ERROR',
      'An Idempotency-Key header of 8 to 200 characters is required',
    );
  }
  return headerValue;
}

export function requestHash(payload: unknown): string {
  return sha256(JSON.stringify(payload));
}

export async function findIdempotentReplay<T>(
  db: Db,
  input: IdempotencyContext,
): Promise<{ status: number; body: T } | null> {
  const row = await db
    .selectFrom('idempotency_keys')
    .select(['request_hash', 'response_status', 'response_body'])
    .where('user_id', '=', input.userId)
    .where('endpoint', '=', input.endpoint)
    .where('key', '=', input.key)
    .executeTakeFirst();
  if (!row) return null;
  if (row.request_hash !== input.requestHash) {
    throw conflict(
      'IDEMPOTENCY_KEY_REUSED',
      'This Idempotency-Key was already used with a different request',
    );
  }
  return { status: row.response_status, body: row.response_body as T };
}

export async function saveIdempotent(
  db: Executor,
  input: IdempotencyContext,
  response: { status: number; body: unknown },
): Promise<void> {
  await db
    .insertInto('idempotency_keys')
    .values({
      user_id: input.userId,
      endpoint: input.endpoint,
      key: input.key,
      request_hash: input.requestHash,
      response_status: response.status,
      response_body: response.body as Record<string, unknown>,
      expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000),
    })
    .onConflict((oc) => oc.columns(['user_id', 'endpoint', 'key']).doNothing())
    .execute();
}
