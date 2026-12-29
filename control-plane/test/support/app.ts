import {
  SESSION_READER,
  type SessionReaderPort,
} from '@identity/application/ports/session-reader.port';
import { CheckRunFacts } from '@insights/application/services/check-run-facts.service';
import { PurgeExpiredTombstones } from '@insights/application/services/purge-expired-tombstones.service';
import { RecheckOpenAlerts } from '@insights/application/services/recheck-open-alerts.service';
import { PurgeRunDigests } from '@maintenance/application/services/purge-run-digests.service';
import { UsageDetectionSchedules } from '@maintenance/application/services/usage-detection-schedules.service';
import type { INestApplication } from '@nestjs/common';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import { ENV } from '@platform/config/config.constants';
import { parseEnv } from '@platform/config/env';
import type { Env } from '@platform/config/env.schema';
import type { AuthenticatedUser } from '@platform/http/authenticated-user';
import { judgesReading } from '@replays/application/ports/judges.fake-spec';
import { JUDGES } from '@replays/application/ports/judges.port';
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

interface TimedJob {
  processDue(): Promise<void>;
}

const pausedJobs = new WeakMap<TimedJob, () => Promise<void>>();

const withTimedJobsPaused = (app: INestApplication): void => {
  const jobs: readonly TimedJob[] = [
    app.get(AutoSearches),
    app.get(CheckRunFacts),
    app.get(UsageDetectionSchedules),
    app.get(PurgeRunDigests),
    app.get(PurgeExpiredTombstones),
    app.get(RecheckOpenAlerts),
  ];

  for (const job of jobs) {
    pausedJobs.set(job, job.processDue.bind(job));
    job.processDue = async () => {};
  }
};

const resumedOnce = async (job: TimedJob, what: string): Promise<void> => {
  const start = pausedJobs.get(job);

  if (!start) {
    throw new Error(`Open the app with openApp to start ${what}`);
  }

  await start();
};

export const autoSearched = (app: INestApplication): Promise<void> =>
  resumedOnce(app.get(AutoSearches), 'automatic searches');

export const usageDetectionLooked = async (
  app: INestApplication,
): Promise<void> => {
  await resumedOnce(
    app.get(UsageDetectionSchedules),
    'usage pattern detection',
  );
  await app.get(UsageDetectionSchedules).idle();
};

export const expiredTombstonesPurged = (app: INestApplication): Promise<void> =>
  resumedOnce(app.get(PurgeExpiredTombstones), 'purging expired tombstones');

const databases = new WeakMap<INestApplication, string>();

export const openApp = async (
  overriding: (
    module: TestingModuleBuilder,
    env: Env,
  ) => TestingModuleBuilder = (module) => module,
  options: {
    readonly env?: Partial<Env>;
    readonly sharingDatabaseOf?: INestApplication;
    // Reads each team's own judge, as Terraform sets it, rather than seating every team on one.
    readonly teamJudges?: boolean;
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
  const module = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(SESSION_READER)
    .useValue(sessionsFromHeader)
    .overrideProvider(ENV)
    .useValue(env);
  const compiled = await overriding(
    options.teamJudges === true
      ? module
      : // Every team the e2e tests seat judges on one judge, unless a test reads the teams' own.
        module.overrideProvider(JUDGES).useValue(judgesReading()),
    env,
  ).compile();
  const app = configureApp(compiled.createNestApplication(APP_OPTIONS));
  const closed = app.close.bind(app);

  withTimedJobsPaused(app);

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
