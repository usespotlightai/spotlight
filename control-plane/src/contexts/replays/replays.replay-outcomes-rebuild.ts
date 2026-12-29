import { parseDatabaseEnv } from '@platform/config/env';
import {
  createDatabase,
  logPoolErrorToStderr,
  openPool,
} from '@platform/persistence/drizzle/drizzle.client';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { ReplayOutcomesRebuild } from '@replays/infrastructure/persistence/drizzle/projections/replay-outcomes-rebuild';
import { DrizzleReplayOutcomes } from '@replays/infrastructure/persistence/drizzle/projections/replay-outcomes.projection';
import { DrizzleReplayRepository } from '@replays/infrastructure/persistence/drizzle/repositories/replay.repository';
import type { DomainEventDispatcher } from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

export interface ReplayOutcomesRebuildSession {
  readonly outcomes: ReplayOutcomesRebuild;
  readonly close: () => Promise<void>;
}

const READ_ONLY: DomainEventDispatcher = {
  dispatch: async () => {
    throw new Error(
      'The replay outcomes rebuild reads replays and never saves them',
    );
  },
};

const writeToStderr = (fields: object, message: string): void => {
  process.stderr.write(`${message} ${JSON.stringify(fields)}\n`);
};

const STDERR: LoggerPort = {
  debug: () => undefined,
  info: () => undefined,
  warn: writeToStderr,
  error: writeToStderr,
};

export const replayOutcomesRebuildOf = (
  context: DrizzleContext,
): ReplayOutcomesRebuild => {
  const outcomes = new DrizzleReplayOutcomes(context);

  return new ReplayOutcomesRebuild(
    context,
    new DrizzleReplayRepository(context, READ_ONLY, outcomes, STDERR),
    outcomes,
  );
};

export const openReplayOutcomesRebuild = (): ReplayOutcomesRebuildSession => {
  const env = parseDatabaseEnv();
  const pool = openPool(env, env.DATABASE_URL, logPoolErrorToStderr);

  return {
    outcomes: replayOutcomesRebuildOf(new DrizzleContext(createDatabase(pool))),
    close: () => pool.end(),
  };
};
