import { Global, Inject, Injectable, Module, type OnModuleDestroy } from '@nestjs/common';
import { Kysely, PostgresDialect, sql } from 'kysely';
import { readFileSync } from 'node:fs';
import { Pool } from 'pg';
import { loadConfig } from '../config';
import type { Database, Db } from './schema';

export const KYSELY = Symbol('KYSELY');

export function createDb(
  connectionString: string,
  ssl: boolean,
  options: { max?: number; caPath?: string; applicationName?: string } = {},
): Db {
  const ca = ssl && options.caPath ? readFileSync(options.caPath, 'utf8') : undefined;
  const pool = new Pool({
    connectionString,
    max: options.max ?? 10,
    ssl: ssl ? { rejectUnauthorized: true, ...(ca ? { ca } : {}) } : undefined,
    application_name: options.applicationName ?? 'buraidah-api',
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 30_000,
    query_timeout: 30_000,
  });
  return new Kysely<Database>({
    dialect: new PostgresDialect({ pool }),
  });
}

export function InjectDb(): ParameterDecorator {
  return Inject(KYSELY);
}

@Injectable()
export class DatabaseLifecycle implements OnModuleDestroy {
  constructor(@Inject(KYSELY) private readonly db: Db) {}

  async onModuleDestroy(): Promise<void> {
    await this.db.destroy();
  }
}

@Global()
@Module({
  providers: [
    {
      provide: KYSELY,
      useFactory: () => {
        const config = loadConfig();
        return createDb(config.DATABASE_URL, config.DATABASE_SSL, {
          max: config.DB_POOL_MAX,
          caPath: config.DATABASE_SSL_CA || undefined,
        });
      },
    },
    DatabaseLifecycle,
  ],
  exports: [KYSELY],
})
export class DbModule {
  /** Readiness probe: the API is not ready until the database answers. */
  static async ping(db: Db): Promise<boolean> {
    try {
      await sql`select 1`.execute(db);
      return true;
    } catch {
      return false;
    }
  }
}
