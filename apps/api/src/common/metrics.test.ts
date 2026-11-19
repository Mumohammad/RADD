import { describe, expect, it } from 'vitest';
import type { Request } from 'express';
import { routeTemplate } from './metrics';

function request(routePath?: string, baseUrl = ''): Request {
  return { baseUrl, route: routePath ? { path: routePath } : undefined } as Request;
}

describe('HTTP metric route labels', () => {
  it('uses the matched route template instead of the concrete URL', () => {
    expect(routeTemplate(request('/bookings/:id'))).toBe('/bookings/:id');
    expect(routeTemplate(request('/admin/jobs/:id/photos', '/api/v1'))).toBe(
      '/api/v1/admin/jobs/:id/photos',
    );
  });

  it('collapses unmatched URLs to a bounded label', () => {
    expect(routeTemplate(request())).toBe('unmatched');
    expect(routeTemplate(request(undefined, '/api/v1'))).toBe('unmatched');
  });
});
