import { Controller, Get, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import { sql } from 'kysely';
import { InjectDb } from '../../db/db.module';
import type { Db } from '../../db/schema';
import { Public } from '../../common/auth-context';
import { loadConfig } from '../../config';
import { apiRegistry } from '../../common/metrics';

@ApiTags('health')
@Controller()
export class HealthController {
  constructor(@InjectDb() private readonly db: Db) {}

  @Public()
  @Get('health/live')
  live(@Res({ passthrough: true }) response: Response) {
    response.setHeader('cache-control', 'no-store');
    return { status: 'ok', service: 'buraidah-api', time: new Date().toISOString() };
  }

  @Public()
  @Get('health/ready')
  async ready(@Res({ passthrough: true }) response: Response) {
    response.setHeader('cache-control', 'no-store');
    try {
      await sql`select 1`.execute(this.db);
      const history = await sql<{ local: string | null; remote: string | null }>`
        select to_regclass('public.schema_migrations')::text as local,
               to_regclass('supabase_migrations.schema_migrations')::text as remote
      `.execute(this.db);
      // Local/self-hosted databases use the app runner's schema_migrations table;
      // Supabase CLI deployments record history in supabase_migrations instead.
      const migrations = history.rows[0]?.remote
        ? await sql<{ count: string }>`
            select count(*)::text as count from supabase_migrations.schema_migrations
          `.execute(this.db)
        : await sql<{ count: string }>`
            select count(*)::text as count from schema_migrations
          `.execute(this.db);
      const applied = Number(migrations.rows[0]?.count ?? 0);
      if (!Number.isFinite(applied) || applied < 1) throw new Error('schema not migrated');
      return { status: 'ready', database: 'ok', migrations: applied };
    } catch {
      response.status(503);
      return { status: 'not_ready', database: 'unavailable_or_unmigrated' };
    }
  }

  @Public()
  @Get('metrics')
  async metrics(@Req() request: Request, @Res() response: Response) {
    const config = loadConfig();
    if (!config.METRICS_ENABLED) {
      response.status(404).send('metrics disabled');
      return;
    }
    if (!this.metricsAuthorized(request, config.METRICS_TOKEN)) {
      response.status(401).type('text/plain').send('unauthorized');
      return;
    }
    response.setHeader('content-type', apiRegistry.contentType);
    response.setHeader('cache-control', 'no-store');
    response.setHeader('x-robots-tag', 'noindex');
    response.send(await apiRegistry.metrics());
  }

  private metricsAuthorized(request: Request, token: string): boolean {
    if (!token) return !loadConfig().isProduction;
    const provided = request.header('authorization') ?? '';
    const expected = `Bearer ${token}`;
    const a = Buffer.from(provided);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
  }
}
