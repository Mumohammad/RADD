import { timingSafeEqual } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from 'prom-client';
import type { WorkerConfig } from './config';
import { logger } from '../common/logger';

export const workerRegistry = new Registry();
collectDefaultMetrics({ register: workerRegistry, prefix: 'buraidah_worker_' });

export const outboxEventsTotal = new Counter({
  name: 'buraidah_outbox_events_total',
  help: 'Outbox events processed by result',
  labelNames: ['result'],
  registers: [workerRegistry],
});

export const deliveryAttemptsTotal = new Counter({
  name: 'buraidah_notification_deliveries_total',
  help: 'Notification gateway attempts by channel and result',
  labelNames: ['channel', 'result'],
  registers: [workerRegistry],
});

export const outboxPendingGauge = new Gauge({
  name: 'buraidah_outbox_pending',
  help: 'Outbox events waiting to be processed',
  registers: [workerRegistry],
});

export const outboxDeadLetterGauge = new Gauge({
  name: 'buraidah_outbox_dead_letter',
  help: 'Outbox events in the dead-letter state',
  registers: [workerRegistry],
});

export const pollDuration = new Histogram({
  name: 'buraidah_worker_poll_duration_seconds',
  help: 'Time spent in one outbox poll',
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [workerRegistry],
});

function authorized(header: string | undefined, token: string): boolean {
  const expected = `Bearer ${token}`;
  const provided = header ?? '';
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function startWorkerHttpServer(config: WorkerConfig, ready: () => Promise<boolean>): Server {
  const server = createServer((request, response) => {
    response.setHeader('cache-control', 'no-store');
    response.setHeader('x-content-type-options', 'nosniff');
    if (request.url === '/health/live') {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ status: 'ok', service: 'buraidah-notification-worker' }));
      return;
    }
    if (request.url === '/health/ready') {
      void ready().then((ok) => {
        response.statusCode = ok ? 200 : 503;
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify({ status: ok ? 'ready' : 'not_ready' }));
      });
      return;
    }
    if (request.url === '/metrics') {
      if (!config.METRICS_ENABLED) {
        response.statusCode = 404;
        response.end('metrics disabled');
        return;
      }
      if (!authorized(request.headers.authorization, config.METRICS_TOKEN)) {
        response.statusCode = 401;
        response.end('unauthorized');
        return;
      }
      void workerRegistry.metrics().then((body) => {
        response.setHeader('content-type', workerRegistry.contentType);
        response.end(body);
      });
      return;
    }
    response.statusCode = 404;
    response.end('not found');
  });
  server.listen(config.WORKER_METRICS_PORT, () => {
    logger.info({ port: config.WORKER_METRICS_PORT }, 'worker metrics listening');
  });
  return server;
}
