import { randomUUID } from 'node:crypto';

import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { HarnessHolds } from '@runs/application/services/harness-holds.service';
import type { HeldHarnessKeys } from '@runs/application/services/held-harness-keys.service';
import { RunClaims } from '@runs/application/services/run-claims.service';
import type { Run } from '@runs/domain/aggregates/run.aggregate';
import { BuiltInHarnesses } from '@runs/infrastructure/harnesses/built-in-harnesses';
import { DrizzleExclusiveClaimLocks } from '@runs/infrastructure/persistence/drizzle/exclusive-claim-locks';
import { DrizzleRunWaits } from '@runs/infrastructure/persistence/drizzle/ledgers/run-waits.ledger';
import { DrizzleHarnessHoldRepository } from '@runs/infrastructure/persistence/drizzle/repositories/harness-hold.repository';
import { DrizzleRunRepository } from '@runs/infrastructure/persistence/drizzle/repositories/run.repository';
import { DrizzleWorkingCopyArchiveRepository } from '@runs/infrastructure/persistence/drizzle/repositories/working-copy-archive.repository';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { oracleProperty } from '@tanstack/oracles';
import { afterAll, beforeAll } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { judgedBy } from './support/laws.mjs';
import { requestedBySpec, requestedByTask } from './support/runs';
import * as schema from './support/schema';

const NOW = new Date('2026-01-02T03:04:05.000Z');

let database: TestDatabase;
let db: DrizzleDatabase;
let runs: DrizzleRunRepository;
let claims: RunClaims;

beforeAll(async () => {
  database = await openDatabase('run_claim_races');
  db = database.db;

  const context = new DrizzleContext(db);
  const events = { dispatch: async () => {} };

  runs = new DrizzleRunRepository(context, events);
  claims = new RunClaims(
    runs,
    telemetryInMemory(),
    { linkActiveSpanTo: async () => {} },
    new DrizzleExclusiveClaimLocks(context),
    new DrizzleWorkingCopyArchiveRepository(context, events),
    new DrizzleRunWaits(context),
    new HarnessHolds(
      new DrizzleHarnessHoldRepository(context),
      new BuiltInHarnesses(),
      { now: () => new Date(), sleep: async () => {} },
    ),
    {
      info: () => {},
      warn: () => {},
      error: () => {},
      debug: () => {},
    },
    partial<HeldHarnessKeys>({ of: async () => [] }),
  );
}, 60_000);

afterAll(async () => {
  await database.close();
});

interface Queue {
  readonly specRuns: number;
  readonly taskRuns: number;
  readonly taskAlreadyLeased: boolean;
  readonly runners: number;
  // Each queue is raced twice, as the database decides who comes first.
  readonly race: 1 | 2;
}

const SPEC = {
  command: { executable: 'sh', args: [] },
  briefing: 'do the thing',
  handover: { options: [], noteLimit: 0 },
  resume: {},
};

interface Queued {
  readonly workspaceId: string;
  readonly taskId: string;
  readonly specRuns: readonly string[];
  readonly taskRuns: readonly string[];
  readonly leasedTaskRun: string | null;
}

const queued = async (input: Queue): Promise<Queued> => {
  const workspaceId = `ws_${randomUUID()}`;
  const taskId = randomUUID();
  const inserted = async (
    state: 'queued' | 'claimed',
    requested: ReturnType<typeof requestedBySpec>,
    id = randomUUID(),
  ) => {
    await db.insert(schema.run).values({
      id,
      workspaceId,
      harness: 'dev',
      state,
      ...(state === 'claimed'
        ? {
            claimedBy: 'runner_earlier',
            leaseExpiresAt: new Date(NOW.getTime() + 60_000),
          }
        : {}),
      placement: [],
      ...requested,
      spec: SPEC,
    });

    return id;
  };

  const specRuns: string[] = [];
  for (let each = 0; each < input.specRuns; each++) {
    const id = randomUUID();
    specRuns.push(await inserted('queued', requestedBySpec(id), id));
  }

  const taskRuns: string[] = [];
  for (let each = 0; each < input.taskRuns; each++) {
    taskRuns.push(await inserted('queued', requestedByTask(taskId)));
  }

  const leasedTaskRun = input.taskAlreadyLeased
    ? await inserted('claimed', requestedByTask(taskId))
    : null;

  return { workspaceId, taskId, specRuns, taskRuns, leasedTaskRun };
};

const claimant = (workspaceId: string) => ({
  runner: RunnerId.of(`runner_${randomUUID()}`),
  workspaceId: WorkspaceId.of(workspaceId),
  harnesses: [HarnessId.of('dev')],
  offer: RunnerOffer.of([]),
  claims: 'any' as const,
  source: null,
});

interface Raced {
  readonly input: Queue;
  readonly queued: Queued;
  readonly handed: readonly { readonly runner: RunnerId; readonly run: Run }[];
  readonly stored: readonly Run[];
}

const stored = async (id: string): Promise<Run> => {
  const run = await runs.findById(RunId.of(id));

  if (!run) {
    throw new Error(`Run ${id} is gone after the race.`);
  }

  return run;
};

const taskRunsOf = (setUp: Queued): readonly string[] => [
  ...setUp.taskRuns,
  ...(nonEmpty(setUp.leasedTaskRun) ? [setUp.leasedTaskRun] : []),
];

const raced = async (input: Queue): Promise<Raced> => {
  const setUp = await queued(input);
  const claimants = Array.from({ length: input.runners }, () =>
    claimant(setUp.workspaceId),
  );
  const results = await Promise.all(
    claimants.map((each) => claims.next(each, NOW)),
  );

  return {
    input,
    queued: setUp,
    handed: results.flatMap((run, at) =>
      run ? [{ runner: claimants[at].runner, run }] : [],
    ),
    stored: await Promise.all(
      [...setUp.specRuns, ...taskRunsOf(setUp)].map(stored),
    ),
  };
};

const queues: readonly Queue[] = [0, 1, 2, 3].flatMap((specRuns) =>
  [0, 1, 2, 3].flatMap((taskRuns) =>
    [false, true].flatMap((taskAlreadyLeased) =>
      [2, 3, 4, 5].flatMap((runners) =>
        ([1, 2] as const).map((race) => ({
          specRuns,
          taskRuns,
          taskAlreadyLeased,
          runners,
          race,
        })),
      ),
    ),
  ),
);

const labelOf = ({
  specRuns,
  taskRuns,
  taskAlreadyLeased,
  runners,
  race,
}: Queue): string =>
  `${runners} runners, ${specRuns} runs of their own, ${taskRuns} of one task${taskAlreadyLeased ? ' that has one leased' : ''}, race ${race}`;

const TWO_AND_A_TASK = {
  enumerated: labelOf({
    specRuns: 2,
    taskRuns: 2,
    taskAlreadyLeased: false,
    runners: 3,
    race: 1,
  }),
};

const { model, driver, check, calibrations } = judgedBy(raced, [
  {
    law: 'each run goes to one runner at most',
    holds: ({ handed }) => {
      const ids = handed.map((each) => each.run.id.value);

      return new Set(ids).size === ids.length;
    },
    broken: {
      history: TWO_AND_A_TASK,
      shows: (outcome) => ({
        ...outcome,
        handed: [...outcome.handed, ...outcome.handed.slice(0, 1)],
      }),
    },
  },
  {
    law: 'the claim is stored of the runner the run was handed to',
    holds: ({ handed, stored: after }) =>
      handed.every((each) => {
        const run = after.find((one) => one.id.equals(each.run.id));

        return (
          run?.state === 'claimed' &&
          (run.claimedBy?.equals(each.runner) ?? false)
        );
      }),
    broken: {
      history: TWO_AND_A_TASK,
      shows: (outcome) => ({
        ...outcome,
        handed: outcome.handed.map((each) => ({
          ...each,
          runner: RunnerId.of('runner_other'),
        })),
      }),
    },
  },
  {
    law: 'one run of a task is leased at a time',
    holds: ({ queued: setUp, stored: after }) => {
      const taskRuns = new Set(taskRunsOf(setUp));

      return (
        after.filter(
          (run) => taskRuns.has(run.id.value) && run.state === 'claimed',
        ).length <= 1
      );
    },
    broken: {
      history: TWO_AND_A_TASK,
      shows: (outcome) => ({
        ...outcome,
        stored: [...outcome.stored, ...outcome.stored],
      }),
    },
  },
  {
    law: 'every run that can be handed out is, while runners are left',
    holds: ({ input, queued: setUp, handed }) => {
      const claimable =
        setUp.specRuns.length +
        (setUp.taskRuns.length > 0 && !nonEmpty(setUp.leasedTaskRun) ? 1 : 0);

      return handed.length === Math.min(claimable, input.runners);
    },
    broken: {
      history: TWO_AND_A_TASK,
      shows: (outcome) => ({ ...outcome, handed: outcome.handed.slice(1) }),
    },
  },
]);

oracleProperty({
  id: 'run-claim-races',
  law: {
    statement:
      'Runners that claim from one queue at the same moment each get a run of their own, and it is stored as theirs. One run of a task is leased at a time. Every other run that waits is handed out, as long as there are runners.',
    authority:
      "The race tests this replaces (#754): 'hands each run to one runner at most', 'stores the claim of the runner it was handed to', 'leases one run of a task at a time', 'hands out every run it can while runners are left'.",
    limits:
      'One workspace, one harness, and runners that may take any run. Postgres decides who comes first, so each queue is raced twice.',
  },
  owns: [
    'src/contexts/runs/application/services/run-claims.service.ts#RunClaims.next',
  ],
  histories: { enumerated: queues },
  label: labelOf,
  model,
  driver,
  check,
  calibrations,
});
