import type { INestApplication, NestApplicationOptions } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { traceOfRequest } from '@platform/errors/trace-of-request';
import { BodyGuard } from '@platform/http/guards/body.guard';
import { API_PREFIX } from '@platform/http/routes';
import { securityHeaders } from '@platform/http/security-headers';
import { interceptWrites } from '@platform/live/live-writes.interceptor';
import { routeOfRequest } from '@platform/telemetry/route-of-request';

export const APP_OPTIONS = {
  // The BodyGuard reads a body once the other guards let the request in.
  bodyParser: false,
  return503OnClosing: true,
} satisfies NestApplicationOptions;

export function configureApp(app: INestApplication): INestApplication {
  app.use(securityHeaders);
  app.use(traceOfRequest);
  app.use(routeOfRequest);
  interceptWrites(app);
  app.setGlobalPrefix(API_PREFIX);
  // The last of the guards: those of the modules are there already.
  app.useGlobalGuards(new BodyGuard(app.get(Reflector)));
  app.enableShutdownHooks();

  return app;
}
