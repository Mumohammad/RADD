import type { Request } from 'express';
import { collectDefaultMetrics, Counter, Histogram, Registry } from 'prom-client';

export const apiRegistry = new Registry();
collectDefaultMetrics({ register: apiRegistry, prefix: 'buraidah_api_' });

export const httpRequestsTotal = new Counter({
  name: 'buraidah_http_requests_total',
  help: 'HTTP requests by method, route template and status',
  labelNames: ['method', 'route', 'status'],
  registers: [apiRegistry],
});

export const httpRequestDuration = new Histogram({
  name: 'buraidah_http_request_duration_seconds',
  help: 'HTTP request duration by method and route template',
  labelNames: ['method', 'route'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [apiRegistry],
});

/**
 * Only the matched Express route template is used as a label. Unmatched URLs
 * are collapsed so arbitrary paths cannot create unbounded label cardinality.
 */
export function routeTemplate(request: Request): string {
  const route = (request as Request & { route?: { path?: string } }).route;
  if (!route?.path) return 'unmatched';
  const path = `${request.baseUrl}${route.path}`.replaceAll('//', '/');
  return path.length > 0 ? path : '/';
}

export function observeHttpRequest(
  method: string,
  route: string,
  status: number,
  durationSeconds: number,
): void {
  const safeMethod = method.slice(0, 16);
  httpRequestsTotal.inc({ method: safeMethod, route, status: String(status) });
  httpRequestDuration.observe({ method: safeMethod, route }, durationSeconds);
}
