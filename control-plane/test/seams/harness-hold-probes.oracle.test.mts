// When a held harness lets runs start again: one run first, and the others once that one got past the limit.
//
//   the limit reset; A is claimed; A loses its runner; A is claimed again; word of the lost attempt comes  // → A alone still tries the harness
//   the limit reset; A is claimed; A hands its turn over                                                  // → all may start
//   the limit reset; A is claimed; the hooks of A do not answer                                           // → the next run may try
//   the limit reset; A is claimed; A is given back; the word comes; A is claimed; the word comes again     // → A alone still tries the harness
import { CompleteRunHandler } from '@runs/application/commands/handlers/complete-run.handler';
import { CompleteRunCommand } from '@runs/application/commands/runner.commands';
import type { HarnessLaunchPort } from '@runs/application/ports/harness-launch.port';
import { runFilesFrom } from '@runs/application/ports/run-files.fake-spec';
import type { EgressSecretFetches } from '@runs/application/services/egress-secret-fetches.service';
import { HarnessHolds } from '@runs/application/services/harness-holds.service';
import type { HeldHarnessKeys } from '@runs/application/services/held-harness-keys.service';
import { HarnessHold } from '@runs/domain/aggregates/harness-hold.aggregate';
import { Run } from '@runs/domain/aggregates/run.aggregate';
import { claimer, orderedFor } from '@runs/domain/aggregates/run.fake-spec';
import { HarnessRetryCooldownError } from '@runs/domain/exceptions/harness-retry-cooldown.error';
import type { HarnessHoldRepository } from '@runs/domain/repositories/harness-hold.repository';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import { runsSubscribers } from '@runs/presentation/events/runs.subscribers';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, type Observe, saying, seen } from './histories';

const RUNS = ['A', 'B'] as const;

type Name = (typeof RUNS)[number];

const DEEDS = [
  'is claimed',
  'loses its runner',
  'is given back',
  'gets no answer from its hooks',
  'is refused its start',
  'cannot fetch',
  'fails its setup',
  'is stopped in its setup',
  'cannot start its agent',
  'meets the limit',
  'hands its turn over',
  'is finished',
  'fails in its work',
] as const;

type Deed = (typeof DEEDS)[number];

const OTHERS = [
  'a person retries',
  '40 minutes pass',
  'the words come',
] as const;

type Step = `${Name} ${Deed}` | (typeof OTHERS)[number];

const STARTS = [
  'the limit reset',
  'the limit holds for hours',
  'the limit reset, and A runs since before it',
  'the limit holds for hours, and A runs since before it',
] as const;

type Start = (typeof STARTS)[number];

// When Spotlight hears that a run left: before the runner's report is worked off, after it, or only when the words come, all of them, and then all of them again.
const HEARINGS = ['at once', 'just after', 'late and twice'] as const;

type Hearing = (typeof HEARINGS)[number];

interface History {
  readonly start: Start;
  readonly hearing: Hearing;
  readonly steps: readonly Step[];
}

// Each step takes two minutes, longer than the lease of a run that nobody renews. A limit that is met resets in 30 minutes.
const STEP = 2;
const RESETS_IN = 30;
const TRIES_AT_MOST = 30;

type MayStart = 'none' | 'one' | 'all';

const doneBy = (step: Step): readonly [Name, Deed] | null => {
  for (const name of RUNS) {
    for (const deed of DEEDS) {
      if (step === `${name} ${deed}`) {
        return [name, deed];
      }
    }
  }

  return null;
};

interface Told {
  readonly mayStart: readonly MayStart[];
  // Whether each step can happen: a run is claimed only from the queue, is finished only once it handed its turn over, and does the rest only while claimed.
  readonly possible: boolean;
}

const HANDS_BACK: readonly Deed[] = [
  'loses its runner',
  'is given back',
  'gets no answer from its hooks',
  'cannot fetch',
  'meets the limit',
];

// What its own report says as it leaves, whenever the words come.
const SAID_IN_ITS_REPORT: readonly Deed[] = [
  'cannot fetch',
  'fails its setup',
  'is stopped in its setup',
  'cannot start its agent',
];

// What a run shows of the harness as it leaves.
const PAST_IT: readonly Deed[] = ['hands its turn over', 'fails in its work'];

const told = ({ start, hearing, steps }: History): Told => {
  let now = 0;
  let until = start.startsWith('the limit reset') ? 0 : 300;
  // The one claim that tries the harness, and whether a person asked for it.
  let trying: {
    claim: number;
    since: number;
    asked: boolean;
  } | null = null;
  let asked = false;
  let open = false;
  let refusedRetries = 0;
  let retryFrom = 0;
  const at: Record<Name, 'claimed' | 'queued' | 'handed over' | 'over'> = {
    A: start.endsWith('since before it') ? 'claimed' : 'queued',
    B: 'queued',
  };
  let claims = 1;
  const claimOf: Record<Name, number> = { A: 1, B: 0 };
  // Claims that were over without a sign. Every word of them comes each time the words come.
  const untold: number[] = [];

  const mayStart = (): MayStart => {
    if (open || (trying && now >= trying.since + TRIES_AT_MOST)) {
      return 'all';
    }

    return !trying && (asked || now >= until) ? 'one' : 'none';
  };
  const letsTheNextTry = (claim: number): void => {
    // Once all may start, no word takes that back.
    if (trying?.claim === claim && mayStart() !== 'all') {
      asked = trying.asked;
      trying = null;
    }
  };
  const isTrying = (name: Name): boolean => trying?.claim === claimOf[name];
  const meetsTheLimit = (name: Name): void => {
    const tries = isTrying(name);
    const isOver = mayStart() === 'all' && !tries;

    if (tries && trying?.asked && !open) {
      refusedRetries += 1;
      retryFrom = now + 5 * 2 ** (refusedRetries - 1);
    } else if (isOver) {
      refusedRetries = 0;
      retryFrom = 0;
    }

    // A run from before the hold says nothing about the one a person let through, and leaves a retry that is asked for.
    const staysOpenFor = trying?.asked === true && !tries && !isOver;
    const waitsStill = trying === null && now < until;

    until = now + RESETS_IN;
    open = false;
    if (!staysOpenFor) {
      trying = null;
    }
    if (!staysOpenFor && !waitsStill) {
      asked = false;
    }
  };
  const seenAfter: MayStart[] = [];

  for (const step of steps) {
    now += step === '40 minutes pass' ? 40 : STEP;

    const done = doneBy(step);

    if (step === 'the words come') {
      untold.forEach(letsTheNextTry);
    } else if (step === 'a person retries') {
      if (now >= retryFrom && !trying && !open && now < until) {
        asked = true;
      }
    } else if (done) {
      const [name, deed] = done;

      if (deed === 'is claimed') {
        if (at[name] !== 'queued') {
          return { mayStart: [], possible: false };
        }

        const may = mayStart();

        if (may !== 'none') {
          at[name] = 'claimed';
          claimOf[name] = ++claims;
        }
        if (may === 'one') {
          trying = {
            claim: claims,
            since: now,
            asked: asked && now < until,
          };
          asked = false;
        }
      } else {
        if (at[name] !== (deed === 'is finished' ? 'handed over' : 'claimed')) {
          return { mayStart: [], possible: false };
        }

        at[name] = HANDS_BACK.includes(deed)
          ? 'queued'
          : deed === 'hands its turn over'
            ? 'handed over'
            : 'over';

        if (deed === 'meets the limit') {
          meetsTheLimit(name);
        } else if (PAST_IT.includes(deed)) {
          if (isTrying(name) && !open) {
            open = true;
            refusedRetries = 0;
            retryFrom = 0;
          }
        } else if (
          hearing !== 'late and twice' ||
          SAID_IN_ITS_REPORT.includes(deed)
        ) {
          // Its own report says so where it made one.
          letsTheNextTry(claimOf[name]);
        } else {
          untold.push(claimOf[name]);
        }
      }
    }

    seenAfter.push(mayStart());
  }

  return { mayStart: seenAfter, possible: true };
};

const STEPS: readonly Step[] = [
  ...DEEDS.map((deed): Step => `A ${deed}`),
  'B is claimed',
  'B loses its runner',
  'B meets the limit',
  'B fails in its work',
  ...OTHERS,
];

const possibleAfter = (
  start: Start,
  hearing: Hearing,
  steps: readonly Step[],
  most: number,
): readonly History[] => [
  ...(steps.length > 0 ? [{ start, hearing, steps }] : []),
  ...(steps.length === most
    ? []
    : STEPS.filter(
        (step) =>
          // Words come of themselves unless they are late, and time passes only between other steps.
          (step !== 'the words come' || hearing === 'late and twice') &&
          // Its own report says that an agent could not start, so late words add nothing to it.
          (step !== 'A cannot start its agent' ||
            hearing !== 'late and twice') &&
          !(step === steps.slice(-1)[0] && doneBy(step) === null),
      )
        .map((step) => [...steps, step])
        .filter((next) => told({ start, hearing, steps: next }).possible)
        .flatMap((next) => possibleAfter(start, hearing, next, most))),
];

// Words that are late say nothing new until they come, so the late ones are those in which they do.
const HISTORIES: readonly History[] = STARTS.flatMap((start) => [
  ...possibleAfter(start, 'at once', [], 3),
  ...possibleAfter(start, 'just after', [], 3),
  ...possibleAfter(start, 'late and twice', [], 5).filter(({ steps }) =>
    steps.slice(-2).includes('the words come'),
  ),
]);

const START = Date.parse('2026-12-24T10:00:00Z');
const at = (minutes: number): Date => new Date(START + minutes * 60_000);

const EXIT_CODES = {
  ended: 0,
  failed: 1,
  'setup-failed': -1,
  stopped: -1,
} as const;

const WORKSPACE = WorkspaceId.of('ws_1');
const ELSEWHERE = WorkspaceId.of('ws_2');
const HARNESS = HarnessId.of('claude-code');

const runOf = (name: string): Run =>
  Run.enqueue({
    id: RunId.of(`run_${name}`),
    workspaceId: WORKSPACE,
    harness: HARNESS,
    ...orderedFor.holdingTurn(`task_${name}`),
    spec: RunSpec.of({
      command: { executable: 'sh', args: [] },
      briefing: 'Build it.',
      handover: { options: ['review'], noteLimit: 0 },
      resume: {},
    }),
  });

const storedHolds = () => {
  const stored = new Map<string, HarnessHold>();
  const keyOf = (workspace: WorkspaceId, harness: HarnessId): string =>
    `${workspace.value}/${harness.value}`;
  const holds: HarnessHoldRepository = {
    find: async (workspace, harness) =>
      stored.get(keyOf(workspace, harness)) ?? null,
    in: async (workspaces) =>
      [...stored.values()].filter((each) =>
        workspaces.some((one) => one.equals(each.workspaceId)),
      ),
    save: async (hold) => {
      stored.set(keyOf(hold.workspaceId, hold.harness), hold);
    },
  };

  return { stored, holds };
};

const run = async (
  { start, hearing, steps }: History,
  observe: Observe,
): Promise<void> => {
  let now = 0;
  const clock = { now: () => at(now), sleep: async () => undefined };
  const { holds } = storedHolds();
  const service = new HarnessHolds(
    holds,
    partial<HarnessLaunchPort>({}),
    clock,
  );
  const runs = new Map<string, Run>();
  const heldIn = (workspaceId: WorkspaceId, resetsAt: number): Promise<void> =>
    holds.save(
      HarnessHold.placed({
        workspaceId,
        harness: HARNESS,
        cause: 'usage-limit',
        resetsAt: at(resetsAt),
        now: at(-60),
      }),
    );

  await heldIn(WORKSPACE, start.startsWith('the limit reset') ? 0 : 300);
  await heldIn(ELSEWHERE, 0);

  const freeing = runsSubscribers(
    partial<Parameters<typeof runsSubscribers>[0]>({ harnessHolds: service }),
  ).find((each) => each.name === 'runs.free-usage-limit-probe-of-left-run');
  const words: { readonly event: DomainEvent; readonly recordedAt: Date }[] =
    [];
  const wordsCome = async (): Promise<void> => {
    for (const { event, recordedAt } of words) {
      if (freeing?.kinds.includes(event.kind)) {
        await freeing.handle(event, { id: 'event_1', recordedAt });
      }
    }
  };
  const toldNow = async (): Promise<void> => {
    if (hearing !== 'late and twice') {
      await wordsCome();
      words.length = 0;
    }
  };
  const save = async (saved: Run): Promise<void> => {
    runs.set(saved.id.value, saved);
    words.push(
      ...saved.pullEvents().map((event) => ({ event, recordedAt: at(now) })),
    );
  };
  const completing = new CompleteRunHandler(
    partial<RunRepository>({
      findById: async (id) => runs.get(id.value) ?? null,
      save,
    }),
    partial<TransactionPort>({
      inTransaction: async <T,>(work: () => Promise<T>): Promise<T> => {
        const done = await work();

        // Others hear of it as soon as it is saved, while the report is still worked off.
        if (hearing === 'at once') {
          await toldNow();
        }
        return done;
      },
    }),
    clock,
    runFilesFrom(),
    {
      showsAUsageLimit: (message) => message === 'limit',
      showsARejectedCredential: () => false,
      showsARefusalByEgress: () => false,
      usageLimitResetIn: () => at(now + RESETS_IN),
    },
    { showsAPassingFetchFailure: (message) => message === 'fetch' },
    service,
    partial<HeldHarnessKeys>({ of: async () => [] }),
    partial<EgressSecretFetches>({}),
  );
  let runners = 0;
  const runnerOf = new Map<string, RunnerId>();
  const claims = async (found: Run): Promise<void> => {
    const runner = RunnerId.of(`runner_${++runners}`);

    if (!(await service.letsThrough(found, runner, at(now)))) {
      return;
    }
    runnerOf.set(found.id.value, runner);
    await save(found.claim(claimer(runner), at(now)));
  };
  const reports = (
    found: Run,
    by: RunnerId,
    outcome: keyof typeof EXIT_CODES,
    message?: string,
    exitCode: number = EXIT_CODES[outcome],
  ): Promise<void> =>
    completing.execute(
      new CompleteRunCommand(
        found.id.value,
        by.value,
        exitCode,
        outcome,
        message,
        outcome === 'ended'
          ? { next: 'review', note: '', attachments: [] }
          : undefined,
      ),
    );
  const does = async (name: Name, deed: Deed): Promise<void> => {
    const found = runs.get(`run_${name}`);

    if (!found) {
      throw new Error(`There is no run ${name}`);
    }
    if (deed === 'is claimed') {
      return claims(found);
    }

    const by = runnerOf.get(found.id.value);

    if (!by) {
      throw new Error(`Nobody claimed run ${name}`);
    }

    switch (deed) {
      case 'loses its runner':
        return save(found.expireLease(at(now)));
      case 'is given back':
        return save(found.unclaimedBy(by, at(now)));
      case 'gets no answer from its hooks':
        return save(found.requeue(by, at(now), 'no answer'));
      case 'is refused its start':
        return save(found.deniedStart(by, 'not now', at(now)));
      case 'cannot fetch':
        return reports(found, by, 'setup-failed', 'fetch');
      case 'fails its setup':
        return reports(found, by, 'setup-failed', 'no checkout');
      case 'is stopped in its setup':
        return reports(found, by, 'stopped');
      case 'cannot start its agent':
        return reports(found, by, 'failed', 'no such command', -1);
      case 'meets the limit':
        return reports(found, by, 'failed', 'limit');
      case 'hands its turn over':
        return reports(found, by, 'ended');
      case 'is finished':
        return save(found.finished(found.attempt));
      case 'fails in its work':
        return reports(found, by, 'failed', 'The tests failed.');
    }
  };
  // How many of two more runs could start now. Nothing of it is kept.
  const mayStart = async (workspace: WorkspaceId): Promise<MayStart> => {
    const hold = await holds.find(workspace, HARNESS);

    if (!hold) {
      return 'all';
    }

    const first = hold.admit(RunId.of('run_next'), at(now), null);

    return !first
      ? 'none'
      : first.admit(RunId.of('run_after'), at(now), null)
        ? 'all'
        : 'one';
  };

  for (const name of RUNS) {
    await save(runOf(name));
  }
  if (start.endsWith('since before it')) {
    const before = RunnerId.of('runner_before');
    const early = runOf('A').claim(claimer(before), at(0));

    runnerOf.set(early.id.value, before);
    runs.set(early.id.value, early);
  }
  words.length = 0;

  const seenAfter: MayStart[] = [];

  for (const step of steps) {
    now += step === '40 minutes pass' ? 40 : STEP;

    const done = doneBy(step);

    if (step === 'the words come') {
      await wordsCome();
      await wordsCome();
    } else if (step === 'a person retries') {
      await service
        .retriedIn(WORKSPACE, HARNESS, at(now))
        .catch((error: unknown) => {
          // A retry soon after one that met the limit again is refused.
          if (!(error instanceof HarnessRetryCooldownError)) {
            throw error;
          }
        });
    } else if (done) {
      await does(...done);
      await toldNow();
    }

    seenAfter.push(await mayStart(WORKSPACE));
  }

  observe('may start', seenAfter);
  observe('elsewhere', await mayStart(ELSEWHERE));
};

oracleProperty({
  id: 'harness-hold-probes',
  law: {
    statement:
      'No run of a workspace starts with a harness that met its limit until the limit resets or a person asks to try again. Then one run tries it, and the others wait. They may start once that run got past the limit, whether it hands over or fails in its own work, or after 30 minutes. When it meets the limit again, all wait for the new reset. When it leaves before its agent showed anything, the next run tries: it lost its runner, was given back, got no answer from its hooks, was refused its start, failed to set up, was stopped before its agent started or could not start its agent. Word that a claim of a run is over takes the try from no later claim of it, however late or often it comes, also when the run went back untried. No word takes back that the others may start, neither after that run got past the limit nor after the 30 minutes. The holds of another workspace stay as they are.',
    authority:
      "harness-hold.aggregate.spec.ts: 'lets one run through once the limit resets, and holds the rest until it ends past the limit', 'lets the others go 30 min after the run let through, should it never report', 'starts over when another run meets a limit after the hold lifted', 'lets the next run through when the one let through was not claimed after all', 'stays with the next attempt of the run let through when it hears late that the attempt before left' and 'stays lifted when it hears only after 30 min that the run let through left'. harness-holds.service.spec.ts: 'lets every run through once the run let through ends without meeting the limit' and 'refuses a second retry for a few minutes after the first met the limit again'. harness-holds.e2e-spec.ts: 'lets the next claim through when the run let through lost its lease before it showed anything'.",
    limits:
      'Two runs of tasks, one harness, a usage limit that always names its reset, and at most three steps, or five when the words come late, as one of the last two. B does only what A does not show already. An agent that cannot start comes only where words are not late. Not here: rejected credentials, a key that changes, waits that grow, a paused run that goes on, a run that is stopped while its agent works, two claims at the same moment, which harness-holds.e2e-spec.ts has. Times are those of one clock, and steps are two minutes apart; no word is judged by the time it was sent. Each claim has a runner of its own, as those of hosts do: a runner that Spotlight started through a pool may ask again after its run went back, and late word of its first claim then takes the try from its second. So does any word from a run let through by a server from before holds kept the runner. A run that its host stops at a time limit under 30 minutes counts as one that lost its runner. An agent that crashes in the middle of its turn counts as one that could not start. Repositories are in memory.',
  },
  owns: [
    'src/contexts/runs/domain/aggregates/harness-hold.aggregate.ts#HarnessHold.admit',
    'src/contexts/runs/domain/aggregates/harness-hold.aggregate.ts#HarnessHold.letThrough',
    'src/contexts/runs/domain/aggregates/harness-hold.aggregate.ts#HarnessHold.passedBy',
    'src/contexts/runs/domain/aggregates/harness-hold.aggregate.ts#HarnessHold.unprobedBy',
    'src/contexts/runs/domain/aggregates/harness-hold.aggregate.ts#HarnessHold.struck',
    'src/contexts/runs/application/services/harness-holds.service.ts#HarnessHolds.probeLeft',
    'src/contexts/runs/application/services/harness-holds.service.ts#HarnessHolds.letsThrough',
    'src/contexts/runs/application/commands/handlers/complete-run.handler.ts#CompleteRunHandler.holdAfter',
  ],
  histories: HISTORIES,
  label: ({ start, hearing, steps }) =>
    `${start}; words ${hearing}; ${steps.join('; ')}`,
  model: (history) => told(history).mayStart,
  driver: noting(run),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'may start',
      'how many runs may start after each step',
      seen(observations, 'may start'),
      expected,
    ) ??
    differs(
      'elsewhere',
      'the hold of another workspace stays as it is',
      seen(observations, 'elsewhere'),
      'one',
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'every run starts while one tries',
      law: 'how many runs may start after each step',
      history: { enumerated: 0 },
      corrupt: saying('may start', ['all']),
    },
    {
      name: 'a try in one workspace takes that of another',
      law: 'the hold of another workspace stays as it is',
      history: { enumerated: 0 },
      corrupt: saying('elsewhere', 'none'),
    },
  ],
});
