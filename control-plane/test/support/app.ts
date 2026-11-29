import {
  SESSION_READER,
  type SessionReaderPort,
} from '@identity/application/ports/session-reader.port';
import { CheckRunFacts } from '@insights/application/services/check-run-facts.service';
import { DetectUsagePatterns } from '@maintenance/application/services/detect-usage-patterns.service';
import type { INestApplication } from '@nestjs/common';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import { ENV } from '@platform/config/config.constants';
import { parseEnv } from '@platform/config/env';
import type { Env } from '@platform/config/env.schema';
import type { AuthenticatedUser } from '@platform/http/authenticated-user';
import { AutoSearches } from '@replays/application/services/auto-searches.service';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import request, { type Agent, type Response } from 'supertest';

import { AppModule } from '@/app.module';
import { APP_OPTIONS, configureApp } from '@/app.setup';

import { clonedDatabase, dropDatabaseLater } from './database';
import { httpServerOf } from './http-server';

export const TEST_USER_HEADER = 'x-test-user';

export type Answer<Body> = Omit<Response, 'body'> & { readonly body: Body };

export interface Problem {
  readonly type: string;
  readonly title: string;
  readonly detail: string;
  readonly errors: readonly {
    readonly path: string;
    readonly message: string;
  }[];
}

const sessionsFromHeader: SessionReaderPort = {
  read: async (headers): Promise<AuthenticatedUser | null> => {
    const id = headers[TEST_USER_HEADER];

    return typeof id === 'string'
      ? { id, email: `${id}@example.com`, name: id }
      : null;
  },
  readBearer: async () => null,
};

const startingSearches = new WeakMap<INestApplication, () => Promise<void>>();

const withManualAutoSearches = (app: INestApplication): void => {
  const searches = app.get(AutoSearches);

  startingSearches.set(app, searches.processDue.bind(searches));
  searches.processDue = async () => {};
};

export const autoSearched = async (app: INestApplication): Promise<void> => {
  const start = startingSearches.get(app);

  if (!start) {
    throw new Error('Open the app with openApp to start automatic searches');
  }

  await start();
};

const withoutTimedSweeps = (app: INestApplication): void => {
  for (const job of [app.get(CheckRunFacts), app.get(DetectUsagePatterns)]) {
    job.processDue = async () => {};
  }
};

const databases = new WeakMap<INestApplication, string>();

export const openApp = async (
  overriding: (
    module: TestingModuleBuilder,
    env: Env,
  ) => TestingModuleBuilder = (module) => module,
  options: {
    readonly env?: Partial<Env>;
    readonly sharingDatabaseOf?: INestApplication;
  } = {},
): Promise<INestApplication> => {
  const shared = options.sharingDatabaseOf
    ? databases.get(options.sharingDatabaseOf)
    : undefined;

  if (options.sharingDatabaseOf && !nonEmpty(shared)) {
    throw new Error('Share the database of an app opened with openApp');
  }

  const env = {
    ...parseEnv(),
    ...options.env,
    DATABASE_URL: shared ?? (await clonedDatabase('app')),
  };
  const compiled = await overriding(
    Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(SESSION_READER)
      .useValue(sessionsFromHeader)
      .overrideProvider(ENV)
      .useValue(env),
    env,
  ).compile();
  const app = configureApp(compiled.createNestApplication(APP_OPTIONS));
  const closed = app.close.bind(app);

  withManualAutoSearches(app);
  withoutTimedSweeps(app);

  app.close = async () => {
    await closed();

    if (!nonEmpty(shared)) {
      dropDatabaseLater(env.DATABASE_URL);
    }
  };

  databases.set(app, env.DATABASE_URL);

  await app.listen(0, '127.0.0.1');

  return app;
};

export const served = (app: INestApplication): Agent => {
  const server = httpServerOf(app);

  if (!server.listening) {
    throw new Error('Open the app with openApp, which serves it on 127.0.0.1');
  }

  return request(server);
};
