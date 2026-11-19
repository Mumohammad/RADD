import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { loadConfig } from './config';
import { AppLogger, attachRequestId, logger, RateLimiter, requestLogger } from './common/logger';

async function bootstrap(): Promise<void> {
  const config = loadConfig();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
    logger: new AppLogger(),
  });

  app.set('trust proxy', 1);
  app.setGlobalPrefix('api/v1');
  app.disable('x-powered-by');
  const origins = [
    config.ADMIN_ORIGIN,
    config.STAFF_ORIGIN,
    ...(config.isProduction ? [] : ['http://localhost:3000']),
    ...config.CORS_EXTRA_ORIGINS.split(',')
      .map((value) => value.trim())
      .filter(Boolean),
  ];
  app.enableCors({
    origin: [...new Set(origins)],
    credentials: false,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['authorization', 'content-type', 'idempotency-key', 'x-step-up-token'],
    exposedHeaders: ['x-request-id', 'retry-after'],
    maxAge: 600,
  });
  app.enableShutdownHooks();

  app.use(
    helmet({
      // The API returns JSON. Swagger UI is development-only, so a page CSP is not needed here.
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'same-site' },
      referrerPolicy: { policy: 'no-referrer' },
      hsts: config.isProduction ? { maxAge: 31_536_000, includeSubDomains: true } : false,
    }),
  );
  app.use(attachRequestId);
  app.use(requestLogger);
  app.use(new RateLimiter(240, 60_000).middleware);
  app.use('/api/v1/auth', new RateLimiter(20, 60_000).middleware);

  if (config.ENABLE_API_DOCS) {
    const swagger = new DocumentBuilder()
      .setTitle('Buraidah Home Services API')
      .setDescription(
        'Company-owned home-services API. Arabic-first, SAR in integer halalas, Asia/Riyadh.',
      )
      .setVersion('1.0.0')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, swagger);
    SwaggerModule.setup('api/v1/docs', app, document);
    // The generated document is also served at /api/v1/docs-json.
  }

  await app.listen(config.PORT);
  logger.info({ port: config.PORT, env: config.NODE_ENV }, 'buraidah api listening');
}

bootstrap().catch((error) => {
  logger.error({ err: error }, 'failed to start');
  process.exit(1);
});
