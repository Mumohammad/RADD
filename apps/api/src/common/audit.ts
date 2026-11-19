import type { Kysely, Transaction } from 'kysely';
import type { Database } from '../db/schema';

export type Executor = Kysely<Database> | Transaction<Database>;

export interface AuditInput {
  actorUserId: string | null;
  actorRole: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  requestId?: string;
  ipHash?: string | null;
  metadata?: Record<string, unknown>;
}

export async function writeAudit(db: Executor, input: AuditInput): Promise<void> {
  await db
    .insertInto('audit_logs')
    .values({
      actor_user_id: input.actorUserId,
      actor_role: input.actorRole,
      action: input.action,
      entity_type: input.entityType,
      entity_id: input.entityId,
      request_id: input.requestId ?? null,
      ip_hash: input.ipHash ?? null,
      metadata: input.metadata ?? {},
    })
    .execute();
}

export interface OutboxInput {
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
  dedupeKey: string;
}

export async function enqueueOutbox(db: Executor, input: OutboxInput): Promise<void> {
  await db
    .insertInto('outbox_events')
    .values({
      event_type: input.eventType,
      aggregate_type: input.aggregateType,
      aggregate_id: input.aggregateId,
      payload: input.payload,
      dedupe_key: input.dedupeKey,
    })
    .onConflict((oc) => oc.column('dedupe_key').doNothing())
    .execute();
}
