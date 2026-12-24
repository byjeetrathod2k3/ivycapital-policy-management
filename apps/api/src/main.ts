import 'reflect-metadata';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
import { GlobalExceptionFilter } from './common/http-helpers.js';

async function bootstrap() {
  const requiredEnv = ['DATABASE_URL', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'ENCRYPTION_MASTER_KEY_V1'];
  const missingEnv = requiredEnv.filter((key) => !process.env[key]?.trim());
  if (missingEnv.length > 0) {
    throw new Error(`Missing required environment variables: ${missingEnv.join(', ')}`);
  }

  const app = await NestFactory.create(AppModule);

  app.use(helmet());
  app.use(cookieParser());
  // Gzip compression for JSON/text responses > 1KB to minimize wire transfer latency
  app.use((req: any, res: any, next: () => void) => {
    const accept = String(req.headers['accept-encoding'] || '');
    if (!accept.includes('gzip')) return next();
    const origJson = res.json.bind(res);
    res.json = (body: unknown) => {
      if (res.headersSent) return origJson(body);
      const raw = Buffer.from(JSON.stringify(body), 'utf8');
      if (raw.length < 1024) return origJson(body);
      zlib.gzip(raw, (err, compressed) => {
        if (err || res.headersSent) return origJson(body);
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.send(compressed);
      });
      return res;
    };
    next();
  });
  app.use((req: any, res: any, next: () => void) => {
    const cid = (req.headers['x-correlation-id'] as string) || crypto.randomUUID();
    req.correlationId = cid;
    res.setHeader('x-correlation-id', cid);
    next();
  });

  const allowedOrigins = (process.env.CORS_ORIGINS || 'http://localhost:3000')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  const allowLan = process.env.ALLOW_LAN_ORIGINS !== 'false';
  const lanOriginRegex =
    /^https?:\/\/(localhost|127\.0\.0\.1|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(:\d+)?$/i;

  app.enableCors({
    origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
      if (!origin || allowedOrigins.includes(origin) || (allowLan && lanOriginRegex.test(origin))) {
        callback(null, true);
        return;
      }
      callback(new Error(`Origin ${origin} not allowed by CORS`), false);
    },
    credentials: true,
  });

  app.setGlobalPrefix('api/v1');
  app.useGlobalFilters(new GlobalExceptionFilter());
  app.enableShutdownHooks();

  if (process.env.NODE_ENV !== 'production') {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('Ivy Capital — Insurance Business Operating System API')
      .setDescription('Enterprise REST API for Ivy Capital IBOS (Insure360 Core)')
      .setVersion('1.0.0')
      .addCookieAuth('ivy_access')
      .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, document);
  }

  const port = Number(process.env.API_PORT || 4000);
  const host = process.env.API_HOST || '0.0.0.0';
  await app.listen(port, host);
  console.log(`Ivy Capital API running on http://${host}:${port}/api/v1 (Swagger: /api/docs)`);
}

bootstrap().catch((err) => {
  console.error('Failed to start API:', err);
  process.exit(1);
});
