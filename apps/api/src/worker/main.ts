import { sql } from 'kysely';
import type { Server } from 'node:http';
import { createDb } from '../db/db.module';
import { logger } from '../common/logger';
import { loadWorkerConfig } from './config';
import { createNotificationSender } from './notification-sender';
import { runWorkerOnce, type WorkerDependencies } from './outbox-worker';
import { outboxDeadLetterGauge, outboxPendingGauge, startWorkerHttpServer } from './metrics';

const BATCH_SIZE = 20;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function workerReady(db: WorkerDependencies['db']): Promise<boolean> {
  try {
    // Validate the columns this worker depends on, not just TCP connectivity.
    await sql`select last_error, available_at from outbox_events limit 0`.execute(db);
    await sql`select outbox_event_id, last_error from notifications limit 0`.execute(db);
    return true;
  } catch {
    return false;
  }
}

async function updateGauges(deps: WorkerDependencies): Promise<void> {
  const { db } = deps;
  try {
    const pending = await sql<{ count: number }>`
      SELECT count(*)::int AS count
      FROM outbox_events
      WHERE status IN ('pending', 'processing')
    `.execute(db);
    const dead = await sql<{ count: number }>`
      SELECT count(*)::int AS count FROM outbox_events WHERE status = 'failed'
    `.execute(db);
    outboxPendingGauge.set(pending.rows[0]?.count ?? 0);
    outboxDeadLetterGauge.set(dead.rows[0]?.count ?? 0);
  } catch (error) {
    logger.warn({ err: error }, 'failed to update worker gauges');
  }
}

async function bootstrap(): Promise<void> {
  const config = loadWorkerConfig();
  const db = createDb(config.DATABASE_URL, config.DATABASE_SSL, {
    max: config.DB_POOL_MAX,
    caPath: config.DATABASE_SSL_CA || undefined,
    applicationName: 'buraidah-notification-worker',
  });
  const sender = createNotificationSender(config);
  const deps: WorkerDependencies = {
    db,
    sender,
    maxAttempts: config.NOTIFICATION_MAX_ATTEMPTS,
  };

  let shuttingDown = false;
  let loop: Promise<void> | null = null;
  let server: Server | null = null;

  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'notification worker shutting down');
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    if (loop) await loop;
    await db.destroy();
    process.exit(0);
  };
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));

  if (config.WORKER_METRICS_PORT > 0) {
    server = startWorkerHttpServer(config, () => workerReady(db));
    server.on('error', (error) => {
      logger.error({ err: error }, 'worker health/metrics server failed');
      void shutdown('server-error');
    });
  }

  logger.info(
    {
      sender: sender.name,
      pollMs: config.NOTIFICATION_POLL_MS,
      maxAttempts: config.NOTIFICATION_MAX_ATTEMPTS,
      workerMetricsPort: config.WORKER_METRICS_PORT,
    },
    'notification worker started',
  );

  loop = (async () => {
    while (!shuttingDown) {
      let processed = 0;
      try {
        processed = await runWorkerOnce(deps, BATCH_SIZE, config.NOTIFICATION_VISIBILITY_SECONDS);
      } catch (error) {
        logger.error({ err: error }, 'outbox poll failed');
      }
      await updateGauges(deps);
      if (processed < BATCH_SIZE) {
        await sleep(config.NOTIFICATION_POLL_MS);
      }
    }
  })();
  await loop;
}

bootstrap().catch((error) => {
  logger.error({ err: error }, 'failed to start notification worker');
  process.exit(1);
});
