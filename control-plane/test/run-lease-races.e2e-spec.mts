import { randomUUID } from 'node:crypto';

import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type {
  RegisteredClaimant,
  RunnerClaimantsPort,
} from '@runners/application/ports/runner-claimants.port';
import { CompleteRunHandler } from '@runs/application/commands/handlers/complete-run.handler';
import { RenewLeaseHandler } from '@runs/application/commands/handlers/renew-lease.handler';
import {
  CompleteRunCommand,
  RenewLeaseCommand,
} from '@runs/application/commands/runner.commands';
import type { ContentHashPort } from '@runs/application/ports/content-hash.port';
import type { HarnessFailuresPort } from '@runs/application/ports/harness-failures.port';
import type { PrepareFailuresPort } from '@runs/application/ports/prepare-failures.port';
import type { EgressSecretFetches } from '@runs/application/services/egress-secret-fetches.service';
import type { HarnessHolds } from '@runs/application/services/harness-holds.service';
import type { HeldHarnessKeys } from '@runs/application/services/held-harness-keys.service';
import type { QueuedRunStores } from '@runs/application/services/queued-run-stores.service';
import type { RunFileSources } from '@runs/application/services/run-file-sources.service';
import { RunLeases } from '@runs/application/services/run-leases.service';
import { Runs } from '@runs/application/services/runs.service';
import type { Run } from '@runs/domain/aggregates/run.aggregate';
import { RunCancelled } from '@runs/domain/events/run-cancelled.event';
import { RunEnded } from '@runs/domain/events/run-ended.event';
import { RunExhausted } from '@runs/domain/events/run-exhausted.event';
import { RunLeaseExpired } from '@runs/domain/events/run-lease-expired.event';
import { DrizzleRunRepository } from '@runs/infrastructure/persistence/drizzle/repositories/run.repository';
import { TranslatedDomainError } from '@shared-kernel/application/errors/translated-domain-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { type GeneratedHistories, oracleProperty } from '@tanstack/oracles';
import fc from 'fast-check';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { judgedBy, racedPremises } from './support/laws.mjs';
import { requestedBySpec, requestedByTask } from './support/runs';
import * as schema from './support/schema';

const CLAIMED_AT = new Date('2026-01-02T03:04:05.000Z');
const LEASE_MS = 60_000;
const HOLDER = 'runner_holder';
const OTHER = 'runner_other';

const TIMES = {
  early: CLAIMED_AT.getTime() + 10_000,
  'at expiry': CLAIMED_AT.getTime() + LEASE_MS,
  late: CLAIMED_AT.getTime() + 90_000,
};

type When = keyof typeof TIMES;

type Action =
  | { readonly kind: 'renew'; readonly by: string; readonly when: When }
  | {
      readonly kind: 'complete';
      readonly failed: boolean;
      readonly when: When;
    }
  | { readonly kind: 'time-out'; readonly when: When }
  | {
      readonly kind: 'sweep' | 'stop' | 'cancel';
      readonly when: When;
    };

type Requester = 'spec' | 'task';

interface History {
  readonly by: Requester;
  readonly all: readonly Action[];
}

const when = fc.constantFrom<When>('early', 'at expiry', 'late');

const action: fc.Arbitrary<Action> = fc.oneof(
  fc.record({
    kind: fc.constant('renew' as const),
    by: fc.constantFrom(HOLDER, OTHER),
    when,
  }),
  fc.record({
    kind: fc.constant('complete' as const),
    failed: fc.boolean(),
    when,
  }),
  fc.record({ kind: fc.constant('time-out' as const), when }),
  fc.record({
    kind: fc.constantFrom('sweep' as const, 'stop' as const, 'cancel' as const),
    when,
  }),
);

const actions = fc.array(action, { minLength: 2, maxLength: 5 });

const requester = fc.constantFrom<Requester>('spec', 'task');

let database: TestDatabase;
let context: DrizzleContext;
let runs: DrizzleRunRepository;
const committed: DomainEvent[] = [];

beforeAll(async () => {
  database = await openDatabase('run_lease_races');
  context = new DrizzleContext(database.db);
  runs = new DrizzleRunRepository(context, {
    dispatch: async (events) =>
      context.afterCommit(() => committed.push(...events)),
  });
}, 60_000);

afterAll(async () => {
  await database.close();
});

const clockAt = (at: number): ClockPort => ({
  now: () => new Date(at),
  sleep: async () => {},
});

const claimants: RunnerClaimantsPort = {
  registeredClaimantOf: async () => null,
  mayUseSecrets: async () => true,
  claimantOf: async () =>
    partial<RegisteredClaimant>({
      harnesses: [],
      claims: 'nothing',
      source: null,
    }),
};

const claimedRun = async (by: Requester): Promise<string> => {
  const id = randomUUID();

  await database.db.insert(schema.run).values({
    id,
    workspaceId: `ws_${id}`,
    harness: 'dev',
    state: 'claimed',
    claimedBy: HOLDER,
    leaseExpiresAt: new Date(CLAIMED_AT.getTime() + LEASE_MS),
    placement: [],
    ...(by === 'task' ? requestedByTask(id) : requestedBySpec(id)),
    spec: {
      command: { executable: 'sh', args: [] },
      briefing: 'do the thing',
      handover: { options: [], noteLimit: 0 },
      resume: {},
    },
  });

  return id;
};

const handover = { next: 'review', note: 'Which queue?' };

const performed = async (runId: string, each: Action): Promise<void> => {
  const clock = clockAt(TIMES[each.when]);
  const service = new Runs(
    runs,
    partial<ContentHashPort>({}),
    clock,
    partial<HeldHarnessKeys>({ of: async () => [] }),
    partial<QueuedRunStores>({ enqueued: async () => {} }),
  );
  const completing = new CompleteRunHandler(
    runs,
    context,
    clock,
    partial<RunFileSources>({}),
    partial<HarnessFailuresPort>({ showsAUsageLimit: () => false }),
    partial<PrepareFailuresPort>({ showsAPassingFetchFailure: () => false }),
    partial<HarnessHolds>({
      struck: async () => {},
      ranPast: async () => {},
    }),
    partial<HeldHarnessKeys>({ of: async () => [] }),
    partial<EgressSecretFetches>({}),
  );

  switch (each.kind) {
    case 'renew':
      return new RenewLeaseHandler(runs, claimants, clock).execute(
        new RenewLeaseCommand(runId, each.by),
      );
    case 'complete':
      return completing.execute(
        new CompleteRunCommand(
          runId,
          HOLDER,
          each.failed ? 1 : 0,
          each.failed ? 'failed' : 'ended',
          undefined,
          handover,
          'session_1',
        ),
      );
    case 'time-out':
      return completing.execute(
        new CompleteRunCommand(runId, HOLDER, -1, 'timed-out'),
      );
    case 'sweep':
      await new RunLeases(
        runs,
        entriesApart(() => clock.now()).apart,
      ).expireLeases(clock.now());
      return;
    case 'stop':
      await service.requestStop(RunId.of(runId));
      return;
    case 'cancel':
      await service.cancel(RunId.of(runId), 'cancelled by a person');
      return;
  }
};

const refused = (error: unknown): boolean =>
  error instanceof TranslatedDomainError || error instanceof DomainError;

interface Raced {
  readonly run: Pick<Run, 'state' | 'leaseExpiresAt' | 'hasEnded'>;
  readonly events: readonly DomainEvent[];
  readonly succeeded: readonly Action[];
}

const about = (event: DomainEvent, runId: string): boolean =>
  'runId' in event &&
  event.runId instanceof RunId &&
  event.runId.value === runId;

const raced = async ({ by, all }: History): Promise<Raced> => {
  const runId = await claimedRun(by);
  const settled = await Promise.allSettled(
    all.map((each) => performed(runId, each)),
  );

  for (const each of settled) {
    if (each.status === 'rejected' && !refused(each.reason)) {
      throw each.reason;
    }
  }

  const run = await runs.findById(RunId.of(runId));

  if (!run) {
    throw new Error(`Run ${runId} is gone after the race.`);
  }

  return {
    run: {
      state: run.state,
      leaseExpiresAt: run.leaseExpiresAt,
      hasEnded: run.hasEnded,
    },
    events: committed.filter((event) => about(event, runId)),
    succeeded: all.filter((_, at) => settled[at].status === 'fulfilled'),
  };
};

const ENDINGS = [RunEnded, RunCancelled, RunExhausted];

const reported = (succeeded: readonly Action[]): boolean =>
  succeeded.some(
    (each) => each.kind === 'complete' || each.kind === 'time-out',
  );

const REPORTED = {
  name: 'its runner reports it done and renews',
  history: {
    by: 'task',
    all: [
      { kind: 'complete', failed: false, when: 'early' },
      { kind: 'renew', by: HOLDER, when: 'early' },
    ],
  },
} as const;

const STOPPED = {
  name: 'a person stops it as its lease runs out',
  history: {
    by: 'spec',
    all: [
      { kind: 'stop', when: 'early' },
      { kind: 'sweep', when: 'late' },
    ],
  },
} as const;

const SWEPT = {
  name: 'two sweeps find its lease run out',
  history: {
    by: 'spec',
    all: [
      { kind: 'sweep', when: 'late' },
      { kind: 'sweep', when: 'late' },
    ],
  },
} as const;

const SWEPT_EARLY = {
  name: 'two sweeps find it while its lease lasts',
  history: {
    by: 'spec',
    all: [
      { kind: 'sweep', when: 'early' },
      { kind: 'sweep', when: 'early' },
    ],
  },
} as const;

const PREMISES = racedPremises<Raced>({
  'an attempt was lost': ({ events }) =>
    events.some((event) => event instanceof RunLeaseExpired),
  'its runner reported it done': ({ succeeded }) => reported(succeeded),
  'a person stopped it': ({ succeeded }) =>
    succeeded.some((each) => each.kind === 'stop'),
  'a sweep ran while the lease lasted': ({ succeeded }) =>
    succeeded.some((each) => each.kind === 'sweep' && each.when === 'early'),
});

const { model, driver, check, calibrations } = judgedBy<History, Raced>(
  PREMISES.counted(raced),
  [
    {
      law: 'it holds a lease exactly while it is claimed',
      holds: ({ run }) =>
        (run.leaseExpiresAt !== null) === (run.state === 'claimed'),
      broken: {
        history: { fixed: REPORTED.name },
        shows: (outcome) => ({
          ...outcome,
          run: { ...outcome.run, leaseExpiresAt: CLAIMED_AT },
        }),
      },
    },
    {
      law: 'its end is committed once, and only when it has ended',
      holds: ({ run, events }) =>
        events.filter((event) => ENDINGS.some((type) => event instanceof type))
          .length === (run.hasEnded ? 1 : 0),
      broken: {
        history: { fixed: REPORTED.name },
        shows: (outcome) => ({
          ...outcome,
          run: { ...outcome.run, hasEnded: true },
          events: [],
        }),
      },
    },
    {
      law: 'it loses each attempt to the sweeper at most once',
      holds: ({ events }) => {
        const lost = events.flatMap((event) =>
          event instanceof RunLeaseExpired ? [event.attempt.number] : [],
        );

        return new Set(lost).size === lost.length;
      },
      broken: {
        history: { fixed: SWEPT.name },
        shows: (outcome) => ({
          ...outcome,
          events: [...outcome.events, ...outcome.events],
        }),
      },
    },
    {
      law: 'an attempt is lost only if its runner timed out or a sweep ran after the lease ended',
      holds: ({ events, succeeded }) =>
        !events.some((event) => event instanceof RunLeaseExpired) ||
        succeeded.some(
          (each) =>
            each.kind === 'time-out' ||
            (each.kind === 'sweep' && each.when !== 'early'),
        ),
      broken: {
        history: { fixed: SWEPT.name },
        shows: (outcome) => ({
          ...outcome,
          succeeded: [{ kind: 'sweep', when: 'early' }],
        }),
      },
    },
    {
      law: 'its runner no longer holds it once it reported it done',
      holds: ({ run, succeeded }) =>
        !reported(succeeded) || run.state !== 'claimed',
      broken: {
        history: { fixed: REPORTED.name },
        shows: (outcome) => ({
          ...outcome,
          run: { ...outcome.run, state: 'claimed' },
          succeeded: [{ kind: 'complete', failed: false, when: 'early' }],
        }),
      },
    },
    {
      law: 'it never goes back on the queue after a person stops it',
      holds: ({ run, succeeded }) =>
        !succeeded.some((each) => each.kind === 'stop') ||
        run.state !== 'queued',
      broken: {
        history: { fixed: STOPPED.name },
        shows: (outcome) => ({
          ...outcome,
          run: { ...outcome.run, state: 'queued' },
          succeeded: [{ kind: 'stop', when: 'early' }],
        }),
      },
    },
    {
      law: 'only the runner that holds the claim renews it',
      holds: ({ succeeded }) =>
        succeeded.every((each) => each.kind !== 'renew' || each.by === HOLDER),
      broken: {
        history: { fixed: REPORTED.name },
        shows: (outcome) => ({
          ...outcome,
          succeeded: [
            ...outcome.succeeded,
            { kind: 'renew', by: OTHER, when: 'early' },
          ],
        }),
      },
    },
  ],
);

const histories: GeneratedHistories<History> = {
  arbitrary: fc.record({ by: requester, all: actions }),
  // As many as the six tests before it had together. Each law now judges all of them.
  runs: 360,
  fixedSeeds: [],
  fixed: [REPORTED, STOPPED, SWEPT, SWEPT_EARLY],
};

oracleProperty({
  id: 'run-lease-races',
  law: {
    statement:
      'A claimed run that its runner, the lease sweeper and a person all reach at the same moment holds a lease exactly while it is claimed, and commits one end if it ends. It loses an attempt once, and only if its runner timed out or its lease ended. It leaves its runner once that reports it done, and stays off the queue once a person stopped it. Only the runner that holds it renews it.',
    authority:
      "The race tests this replaces (#754): 'holds a lease exactly while it is claimed', 'commits its end once, and only when it has ended', 'loses each attempt to the sweeper at most once', 'is no longer held by its runner once the runner reports it done', 'never goes back on the queue after a person stops it', 'lets only the runner that holds the claim renew it'.",
    limits:
      'Two to five writes on one run. Postgres decides who comes first, so a history covers one order per run.',
  },
  owns: [
    'src/contexts/runs/application/commands/handlers/renew-lease.handler.ts#RenewLeaseHandler.execute',
    'src/contexts/runs/application/commands/handlers/complete-run.handler.ts#CompleteRunHandler.execute',
    'src/contexts/runs/application/services/run-leases.service.ts#RunLeases.expireLeases',
    'src/contexts/runs/application/services/runs.service.ts#Runs.requestStop',
    'src/contexts/runs/application/services/runs.service.ts#Runs.cancel',
  ],
  histories,
  model,
  driver,
  check,
  calibrations,
});

it('comes to each premise of its laws', () => {
  expect(PREMISES.neverMet()).toEqual([]);
});
