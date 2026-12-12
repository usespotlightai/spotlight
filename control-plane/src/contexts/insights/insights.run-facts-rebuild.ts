import type { RunEndingsPort } from '@insights/application/ports/run-endings.port';
import type { SendBackCausesPort } from '@insights/application/ports/send-back-causes.port';
import { ProjectRunFacts } from '@insights/application/services/project-run-facts.service';
import { RebuildRunFacts } from '@insights/application/services/rebuild-run-facts.service';
import { DrizzleRunFacts } from '@insights/infrastructure/persistence/drizzle/projections/run-facts.projection';
import { DrizzlePullRequestRecordRepository } from '@insights/infrastructure/persistence/drizzle/repositories/pull-request-record.repository';
import { DrizzleRunRecordRepository } from '@insights/infrastructure/persistence/drizzle/repositories/run-record.repository';
import { DrizzleTaskActionsRepository } from '@insights/infrastructure/persistence/drizzle/repositories/task-actions.repository';
import { parseDatabaseEnv } from '@platform/config/env';
import {
  createDatabase,
  logPoolErrorToStderr,
  openPool,
} from '@platform/persistence/drizzle/drizzle.client';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { DomainEventDispatcher } from '@shared-kernel/application/ports/domain-event-dispatcher.port';

export interface RunFactsRebuild {
  readonly facts: RebuildRunFacts;
  readonly close: () => Promise<void>;
}

const READ_ONLY: DomainEventDispatcher = {
  dispatch: async () => {
    throw new Error('The run facts rebuild reads runs and never saves them');
  },
};

// Maintenance owns why a send-back or a stop was no failure of its run, so the caller hands both in.
export const openRunFactsRebuild = (
  endings: RunEndingsPort,
  sendBacksIn: (context: DrizzleContext) => SendBackCausesPort,
): RunFactsRebuild => {
  const env = parseDatabaseEnv();
  const pool = openPool(env, env.DATABASE_URL, logPoolErrorToStderr);
  const context = new DrizzleContext(createDatabase(pool));

  return {
    facts: new RebuildRunFacts(
      new ProjectRunFacts(
        new DrizzleRunRecordRepository(context, READ_ONLY),
        new DrizzleTaskActionsRepository(context, READ_ONLY),
        new DrizzlePullRequestRecordRepository(context, READ_ONLY),
        new DrizzleRunFacts(context),
        endings,
        sendBacksIn(context),
        context,
      ),
    ),
    close: () => pool.end(),
  };
};
