// What becomes of the judgings of a replay that the stop of its search cut short.
//
//   its judge is queued, a person stops the search      // → no judge starts, the run is not judged
//   a runner has its judge, a person stops the search   // → the judge ends its work, and its verdict counts
//   its judge is queued, its station leaves the line    // → judged, as if nothing stopped
//   the two judges of a comparison are queued, a person stops the search  // → neither starts, though the replay had finished
import type {
  AssistRunOrder,
  RunsPort,
} from '@assist/application/ports/runs.port';
import { AssistSessions } from '@assist/application/services/assist-sessions.service';
import type { AssistSession } from '@assist/domain/aggregates/assist-session.aggregate';
import { AssistSessionOrdered } from '@assist/domain/events/assist-session-ordered.event';
import { AssistSessionVersionConflictError } from '@assist/domain/exceptions/assist-session-version-conflict.error';
import type { AssistSessionRepository } from '@assist/domain/repositories/assist-session.repository';
import { Runs as AssistRuns } from '@assist/infrastructure/acl/runs.adapter';
import { JsonSchemaResultChecks } from '@assist/infrastructure/json/json-schema-result-checks';
import {
  A_JUDGE,
  A_JUDGE_PROFILE,
  judgesReading,
} from '@replays/application/ports/judges.fake-spec';
import { ChangeJudge } from '@replays/application/services/change-judge.service';
import { JudgingsNeeded } from '@replays/application/services/judgings-needed.service';
import {
  InMemoryChangeJudgings,
  InMemorySideBySideJudgings,
} from '@replays/application/services/judgings.fake-spec';
import { PairJudge } from '@replays/application/services/pair-judge.service';
import {
  acceptedChangesFor,
  FakeInsights,
  FakeJudgedRuns,
} from '@replays/application/services/replays.fake-spec';
import { WakeUnneededJudgings } from '@replays/application/services/wake-unneeded-judgings.service';
import { WorkChangeJudgings } from '@replays/application/services/work-change-judgings.service';
import { WorkSideBySideJudgings } from '@replays/application/services/work-side-by-side-judgings.service';
import { ChangeJudging } from '@replays/domain/aggregates/change-judging.aggregate';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { SideBySideJudging } from '@replays/domain/aggregates/side-by-side-judging.aggregate';
import { gatingAgain } from '@replays/domain/reopened-gates.fake-spec';
import {
  aSearch,
  BY,
  NOW,
  replayedAs,
  replayFor,
  slots,
} from '@replays/domain/replays.fake-spec';
import { InMemoryJudgeRefusals } from '@replays/domain/repositories/judge-refusal.fake-spec';
import { judgingAtCeilingOf } from '@replays/domain/services/spent-so-far';
import {
  isJudgingAttempt,
  type JudgingAttempt,
} from '@replays/domain/value-objects/judging-attempt';
import { Money } from '@replays/domain/value-objects/money.vo';
import { AssistChangeJudge } from '@replays/infrastructure/judging/assist-change-judge';
import { AssistSideBySideJudge } from '@replays/infrastructure/judging/assist-side-by-side-judge';
import {
  changeJudgingRow,
  toChangeJudging,
} from '@replays/infrastructure/persistence/drizzle/mappers/change-judging.mapper';
import type { RunFacts } from '@runs/application/ports/run-facts.port';
import type { HeldHarnessKeys } from '@runs/application/services/held-harness-keys.service';
import type { QueuedRunStores } from '@runs/application/services/queued-run-stores.service';
import { Runs } from '@runs/application/services/runs.service';
import { Run } from '@runs/domain/aggregates/run.aggregate';
import { claimer, orderedFor } from '@runs/domain/aggregates/run.fake-spec';
import { RunVersionConflictError } from '@runs/domain/exceptions/run-version-conflict.error';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { HandoverReport } from '@runs/domain/value-objects/handover-report.vo';
import { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { JsonValue } from '@shared-kernel/domain/json-value';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { z } from 'zod';

import { noting, saying, seen } from './histories';
import { storedAndRead } from './run-lives';
import { PATTERN, patternSearch, SEED, SET } from './searches-in-memory';

const RUN = RunId.of('replay_run_1');

// The seed's run of the same task, which the comparison sets it beside.
const OTHER = RunId.of('seed_run_1');

const RUNNER = RunnerId.of('runner_1');

const ATTEMPTS: Readonly<Record<JudgingAttempt, string>> = {
  1: 'the judging of a run',
  2: 'its second judging, which reads the judge',
  3: 'the mark of a pattern claim',
  4: 'the second mark of a pattern claim',
  5: 'the mark of a judge proposal',
  6: 'the second mark of a judge proposal',
  7: 'the judging of the work people sent back',
};

const COMPARISON = 'comparison';

// One judging of the run, or its comparison with another one, which asks two judges, one for each order.
type Asks = JudgingAttempt | typeof COMPARISON;

const nameOf = (asks: Asks): string =>
  asks === COMPARISON ? 'its comparison with the seed’s run' : ATTEMPTS[asks];

const READ_BY_THE_REPLAY_ALONE: readonly number[] = [1, 3, 4];

const READ_BY_NO_CALIBRATION: readonly number[] = [3, 4];

// A proposal's marks and the work people sent back have a budget of their own.
const PAID_BY_THE_REPLAY: readonly number[] = [1, 2, 3, 4];

interface Stopped {
  readonly search: Search;
  readonly replay: Replay;
}

const replayed = (repeats = 1): Replay =>
  replayFor(SET, SEED.value, 'live', null, true, repeats).reserving(
    slots(1),
    () => RUN,
    NOW,
  );

const spent = (replay: Replay): Replay =>
  replay.spentSoFarAt(Money.of(100, 'USD'), Money.of(1, 'USD'), NOW);

const cut = (search: Search): Stopped => ({
  search,
  replay: replayed().stop(NOW, BY, 'search-ended'),
});

const searching = (): Search => patternSearch(PATTERN);

// Nobody asked for it, so it gives way to the search of a pattern.
const scheduled = (): Search => aSearch({ set: SET });

const STOPS: Readonly<
  Record<
    string,
    {
      readonly wantedNoMore: boolean;
      // The search is wanted no more, but its replay did not end by it, so only its comparisons are read by nobody.
      readonly leavesComparisons?: true;
      readonly atCeiling?: true;
      // A calibration reads its judgings, and not the marks of the pattern claim.
      readonly calibrates?: true;
      readonly after: () => Stopped;
    }
  >
> = {
  'a person stops the search': {
    wantedNoMore: true,
    after: () => cut(searching().stop(NOW, BY)),
  },
  'a person stops the gate of the finished search': {
    wantedNoMore: true,
    after: () => cut(gatingAgain(SET).stop(NOW, BY)),
  },
  'a person stops the search, whose replay reached its ceiling': {
    wantedNoMore: true,
    atCeiling: true,
    after: () => ({
      search: searching().stop(NOW, BY),
      replay: spent(replayed()),
    }),
  },
  'a person stops the search, whose seed measured the station up to its ceiling':
    {
      wantedNoMore: true,
      atCeiling: true,
      calibrates: true,
      after: () => ({
        search: searching().stop(NOW, BY),
        replay: spent(replayed(2)),
      }),
    },
  'the searches are turned off, and the replay reached its ceiling': {
    wantedNoMore: true,
    atCeiling: true,
    after: () => ({
      search: searching().turnOff(NOW),
      replay: spent(replayed()),
    }),
  },
  'the searches are turned off': {
    wantedNoMore: true,
    after: () => cut(searching().turnOff(NOW)),
  },
  'the searches are turned off at the gate of the finished one': {
    wantedNoMore: true,
    after: () => cut(gatingAgain(SET).turnOff(NOW)),
  },
  'the search of a pattern takes its place': {
    wantedNoMore: true,
    after: () => cut(scheduled().supersededByPattern(NOW)),
  },
  'the search of a pattern takes its place, and the replay reached its ceiling':
    {
      wantedNoMore: true,
      atCeiling: true,
      after: () => ({
        search: scheduled().supersededByPattern(NOW),
        replay: spent(replayed()),
      }),
    },
  'the search of a pattern takes its place, and its seed measured the station up to its ceiling':
    {
      wantedNoMore: true,
      atCeiling: true,
      calibrates: true,
      after: () => ({
        search: scheduled().supersededByPattern(NOW),
        replay: spent(replayed(2)),
      }),
    },
  'its station leaves the line': {
    wantedNoMore: false,
    after: () => cut(searching().stationLeft(NOW)),
  },
  'the team changes its judge': {
    wantedNoMore: false,
    after: () => cut(searching().judgeChanged(NOW)),
  },
  'a person stops the replay, and then the search': {
    wantedNoMore: false,
    leavesComparisons: true,
    after: () => ({
      search: searching().stop(NOW, BY),
      replay: replayed().stop(NOW, BY, 'requested'),
    }),
  },
  'a person stops the search, whose replay finished': {
    wantedNoMore: false,
    leavesComparisons: true,
    after: () => ({
      search: searching().stop(NOW, BY),
      replay: replayedAs(
        replayFor(SET, SEED.value, 'live', null, true),
        () => 'completed',
        1,
        'USD',
        undefined,
        () => RUN,
      ),
    }),
  },
  'a person stops the search, whose replay goes on': {
    wantedNoMore: false,
    leavesComparisons: true,
    after: () => ({ search: searching().stop(NOW, BY), replay: replayed() }),
  },
};

// How far the judge is at the stop, how many judges start after it where the judging is still needed, and whether one is queued by the time of the second look.
const STANDINGS = {
  'nobody asked the judge yet': { starts: 1, underWay: false, waits: false },
  'its run is ordered and not queued yet': {
    starts: 1,
    underWay: false,
    waits: true,
  },
  'its run is queued': { starts: 1, underWay: false, waits: true },
  'its run is queued, and the team had no judge for a while': {
    starts: 1,
    underWay: false,
    waits: true,
  },
  'its run is queued, and the server that looked died': {
    // The next look asks again, as it cannot know that the first was asked.
    starts: 2,
    underWay: false,
    waits: true,
  },
  'its run failed': { starts: 1, underWay: false, waits: false },
  'a runner has its run': { starts: 0, underWay: true, waits: false },
  'a runner has one of its two runs': {
    starts: 1,
    underWay: false,
    waits: true,
  },
  'a runner has one of its two runs, and the other is ordered and not queued yet':
    { starts: 1, underWay: false, waits: true },
  'one of its two runs gave its answer, and the other is queued': {
    starts: 1,
    underWay: false,
    waits: true,
  },
  'one of its two runs is queued, and the other is ordered and not queued yet':
    { starts: 1, underWay: false, waits: true },
  'a runner has the first of its two runs, and the server died before it ordered the second':
    {
      // The next look asks both again, in another round.
      starts: 2,
      underWay: false,
      waits: false,
    },
  'a runner lost its run, which is queued again': {
    starts: 0,
    underWay: true,
    waits: false,
  },
  'it gave its answer and its run goes on': {
    starts: 0,
    underWay: true,
    waits: false,
  },
  'it gave its answer and its run ended': {
    starts: 0,
    underWay: true,
    waits: false,
  },
} as const;

type Standing = keyof typeof STANDINGS;

const isStanding = (name: string): name is Standing => name in STANDINGS;

const LOOKS = [
  'one server looks',
  'two servers look at once',
  'one server looks while the news of the stop wakes the judging',
  'the server that looks dies before it saves',
] as const;

interface History {
  readonly asks: Asks;
  readonly stop: string;
  readonly standing: Standing;
  readonly looks: (typeof LOOKS)[number];
}

interface After {
  readonly judging: string;
  // Judges that a runner took for the first time after Spotlight looked.
  readonly started: number;
  readonly cancelled: number;
  // Whether a judging nobody needs was over by the second look, while a runner may still have a judge of it.
  readonly overAtOnce: boolean | null;
}

// Judges that still start where a judging others read asked for none it knows of when its replay reached its ceiling: only one asked for and forgotten. It ends unjudged, as it did before.
const FORGOTTEN_AT_CEILING: Partial<Readonly<Record<Standing, number>>> = {
  'nobody asked the judge yet': 0,
  'its run is queued, and the team had no judge for a while': 1,
  'its run is queued, and the server that looked died': 1,
  'its run failed': 0,
};

const isUnneeded = ({ asks, stop }: History): boolean => {
  const { wantedNoMore, leavesComparisons, calibrates } = STOPS[stop];

  return asks === COMPARISON
    ? wantedNoMore || leavesComparisons === true
    : wantedNoMore &&
        (calibrates
          ? READ_BY_NO_CALIBRATION
          : READ_BY_THE_REPLAY_ALONE
        ).includes(asks);
};

// Where the two judges of a comparison stand apart, and how many of them a runner has not taken by the time of the second look.
const APART: Partial<Readonly<Record<Standing, number>>> = {
  'a runner has one of its two runs': 1,
  'a runner has one of its two runs, and the other is ordered and not queued yet': 1,
  'one of its two runs gave its answer, and the other is queued': 1,
  'one of its two runs is queued, and the other is ordered and not queued yet': 2,
  'a runner has the first of its two runs, and the server died before it ordered the second': 1,
};

// Every judge may still answer, or its answer waits for its run to end, so the judging waits for it.
const WAITS_ON: readonly Standing[] = [
  'it gave its answer and its run goes on',
  'a runner has its run',
  'a runner lost its run, which is queued again',
];

const WAKES: History['looks'] =
  'one server looks while the news of the stop wakes the judging';

const DIES: History['looks'] = 'the server that looks dies before it saves';

const ASKED: readonly Asks[] = [
  ...Object.keys(ATTEMPTS).map(Number).filter(isJudgingAttempt),
  COMPARISON,
];

const histories = ASKED.flatMap((asks) =>
  Object.keys(STOPS).flatMap((stop) =>
    Object.keys(STANDINGS)
      .filter(isStanding)
      .flatMap((standing) =>
        LOOKS.map((looks): History => ({ asks, stop, standing, looks })),
      ),
  ),
)
  .filter((each) => each.looks !== DIES || isUnneeded(each))
  .filter(
    ({ asks, standing }) =>
      APART[standing] === undefined || asks === COMPARISON,
  );

const MINUTE_MS = 60_000;

const LEASE_MS = 31 * MINUTE_MS;

const VERDICT = {
  reference: {
    met: true,
    reasons: [{ text: 'It drains.', steps: [], hunks: [RUN.value] }],
  },
  claims: [
    {
      index: 0,
      applies: true,
      met: true,
      reasons: [{ text: 'It drains.', steps: [], hunks: [RUN.value] }],
    },
  ],
};

class InMemorySessions implements AssistSessionRepository {
  readonly stored = new Map<string, AssistSession>();
  readonly events: DomainEvent[] = [];

  async findOrdered(
    ...[workspaceId, purpose, key]: Parameters<
      AssistSessionRepository['findOrdered']
    >
  ) {
    return (
      [...this.stored.values()].find(
        (each) =>
          each.workspaceId.equals(workspaceId) &&
          each.purpose.equals(purpose) &&
          each.key.equals(key),
      ) ?? null
    );
  }

  async findByRun(run: RunId) {
    return (
      [...this.stored.values()].find((each) => each.run.equals(run)) ?? null
    );
  }

  async add(session: AssistSession) {
    if (
      await this.findOrdered(session.workspaceId, session.purpose, session.key)
    ) {
      return false;
    }
    this.stored.set(session.id.value, session);
    this.events.push(...session.pullEvents());
    return true;
  }

  async save(session: AssistSession) {
    if (!this.stored.has(session.id.value)) {
      throw new AssistSessionVersionConflictError();
    }
    this.stored.set(session.id.value, session);
    this.events.push(...session.pullEvents());
  }

  async unsettledOf() {
    return [];
  }

  async ofWorkspace() {
    return [...this.stored.values()];
  }

  async remove(session: AssistSession) {
    this.stored.delete(session.id.value);
  }
}

// The judging, whose server may die: nothing it writes after its lease is kept.
const dying = <T,>(judgings: { save(judging: T): Promise<void> }) => {
  const save = judgings.save.bind(judgings);
  let dies = false;
  let leased = false;

  judgings.save = async (judging) => {
    if (dies && leased) {
      return;
    }
    leased = dies;
    await save(judging);
  };

  return (now: boolean): void => {
    dies = now;
    leased = false;
  };
};

// What a judge of a comparison answers: that both do as well, by a hunk of each that it was shown.
const TIE_SHOWN = z.object({
  a: z.object({ hunks: z.array(z.object({ id: z.string() })) }),
  b: z.object({ hunks: z.array(z.object({ id: z.string() })) }),
});

const tieOf = (files: AssistRunOrder['files']) => {
  const { a, b } = TIE_SHOWN.parse(JSON.parse(files['evidence.json'] ?? ''));

  return {
    preferred: 'tie',
    reasons: [
      {
        text: 'Both drain the queue.',
        hunks: [...a.hunks, ...b.hunks].map((each) => each.id),
      },
    ],
  };
};

const inTurn = () => {
  let last: Promise<unknown> = Promise.resolve();

  return {
    inTransaction: <T,>(work: () => Promise<T>): Promise<T> => {
      const next = last.then(work);

      last = next.catch(() => {});

      return next;
    },
  };
};

const judgeRunOf = (order: AssistRunOrder): Run =>
  Run.enqueue({
    id: order.run,
    workspaceId: order.workspaceId,
    harness: HarnessId.of('claude-code'),
    ...orderedFor.isolated(order.run.value),
    workingCopy: null,
    now: NOW,
    spec: RunSpec.of({
      command: { executable: 'sh', args: [] },
      briefing: order.briefing,
      handover: { options: [], noteLimit: 0 },
      resume: {},
    }),
  });

const oneJudging = async (asks: Asks) => {
  let at = NOW.getTime();
  const clock = { now: () => new Date(at), sleep: async () => {} };
  const errors: string[] = [];
  const kept = new Map<string, Run>();
  const answerOf = new Map<string, JsonValue>();
  let cancelled = 0;
  let started = 0;
  let judgeIsSet = true;
  let stopped: Stopped = { search: searching(), replay: replayed() };

  const keepRun = (run: Run): void => {
    const { value } = run.id;
    const before = kept.get(value);

    if (before && before.version !== run.version) {
      throw new RunVersionConflictError(value);
    }
    cancelled += run
      .pullEvents()
      .filter((each) => each.kind === 'run.cancelled').length;
    kept.set(value, storedAndRead(run, before ? run.version + 1 : undefined));
  };
  const runs = new AssistRuns(
    new Runs(
      partial<RunRepository>({
        findById: async (id) => kept.get(id.value) ?? null,
        save: async (run) => keepRun(run),
      }),
      { sha256: (text) => text },
      clock,
      partial<HeldHarnessKeys>({}),
      partial<QueuedRunStores>({}),
    ),
    {
      of: async (ids) =>
        ids.flatMap((id) => {
          const run = kept.get(id.value);

          return run
            ? [
                partial<RunFacts>({
                  runId: id,
                  started: run.hasStarted,
                  ended: run.endedAt !== null,
                }),
              ]
            : [];
        }),
    },
    partial({}),
    partial({}),
    partial({}),
    partial({}),
    partial({}),
    partial({}),
  );
  const sessions = new InMemorySessions();
  let ids = 0;
  const assist = new AssistSessions(
    sessions,
    partial<RunsPort>({
      enqueue: async (order) => {
        keepRun(judgeRunOf(order));
        answerOf.set(
          order.run.value,
          asks === COMPARISON ? tieOf(order.files) : VERDICT,
        );

        return {
          outcome: 'enqueued',
          on: { harness: 'claude-code', model: A_JUDGE.model },
        };
      },
      isLeasedBy: async () => true,
      cancelUnstarted: (run, reason) => runs.cancelUnstarted(run, reason),
    }),
    new JsonSchemaResultChecks(),
    { generate: () => `judge_${(ids += 1)}` },
    clock,
  );
  // The replay as it waits for this judging.
  const awaiting = (): Replay =>
    partial<Replay>(
      asks === COMPARISON
        ? {
            awaitedJudgings: [],
            awaitedComparisons: [{ runId: RUN, otherRunId: OTHER }],
          }
        : {
            awaitedJudgings: [{ runId: RUN, judging: asks }],
            awaitedComparisons: [],
          },
    );
  const judgings = new InMemoryChangeJudgings();
  const comparisons = new InMemorySideBySideJudgings();
  const dies = [dying(judgings), dying(comparisons)];
  const accepted = acceptedChangesFor(new FakeInsights());
  const transaction = inTurn();
  const needs = new JudgingsNeeded(
    {
      ranAs: async (run) => (stopped.replay.ran(run) ? stopped.replay : null),
    },
    {
      find: async (id) =>
        id.equals(stopped.search.id) ? stopped.search : null,
    },
  );
  const wake = new WakeUnneededJudgings(
    {
      find: async () => awaiting(),
      ofSearch: async () => [awaiting()],
    },
    { find: async () => stopped.search },
    judgings,
    comparisons,
    needs,
    clock,
  );
  const judges = judgesReading(() =>
    judgeIsSet
      ? { status: 'set', judge: A_JUDGE, profile: A_JUDGE_PROFILE }
      : { status: 'unset' },
  );
  const logger = partial<LoggerPort>({
    warn: () => undefined,
    error: (about: { readonly err?: unknown }) => {
      errors.push(String(about.err));
    },
  });
  const reports = {
    report: (error: unknown) => errors.push(`reported: ${String(error)}`),
  };
  const working = () =>
    asks === COMPARISON
      ? new WorkSideBySideJudgings(
          comparisons,
          new PairJudge(
            new FakeJudgedRuns(),
            accepted,
            new AssistSideBySideJudge(assist),
          ),
          needs,
          judges,
          new InMemoryJudgeRefusals(),
          clock,
          transaction,
          logger,
          reports,
          telemetryInMemory(),
        )
      : new WorkChangeJudgings(
          judgings,
          new ChangeJudge(
            new FakeJudgedRuns(),
            accepted,
            new AssistChangeJudge(assist),
          ),
          {
            judgingAtCeiling: async () =>
              PAID_BY_THE_REPLAY.includes(asks)
                ? judgingAtCeilingOf(stopped.replay, stopped.search, null)
                : 'judges',
          },
          needs,
          judges,
          new InMemoryJudgeRefusals(),
          clock,
          transaction,
          logger,
          reports,
          telemetryInMemory(),
        );
  const servers = [working(), working()];
  const asked = {
    runId: RUN,
    workspaceId: SET.workspaceId,
    teamId: SET.station.teamId,
    criteria: JudgeCriteria.of({ claims: ['It drains.'] }),
    reference: RunId.of('original_1'),
    referenceStacks: [],
    judgedBy: A_JUDGE.identity,
    now: NOW,
  };

  if (asks === COMPARISON) {
    await comparisons.add(
      SideBySideJudging.requested({ ...asked, otherRunId: OTHER }),
    );
  } else {
    await judgings.add(
      toChangeJudging({
        ...changeJudgingRow(ChangeJudging.requested(asked)),
        attempt: asks,
      }),
    );
  }

  const row = () =>
    present([...judgings.stored.values(), ...comparisons.stored.values()][0]);
  const changed = (
    state: Run['state'],
    change: (run: Run) => Run,
    atMost = kept.size,
  ): readonly RunId[] =>
    [...kept.values()]
      .filter((each) => each.state === state)
      .slice(0, atMost)
      .map((each) => {
        keepRun(change(each));

        return each.id;
      });
  const ends = async (failed: boolean): Promise<void> => {
    const ended = changed('claimed', (run) =>
      run.complete(
        RUNNER,
        RunOutcome.of({ exitCode: ExitCode.of(failed ? 1 : 0), failed }),
        HandoverReport.none(),
        clock.now(),
      ),
    );

    for (const run of ended) {
      await assist.runEnded({
        runId: run.value,
        failed,
        endedAt: clock.now(),
      });
    }
  };
  const answers = async (): Promise<void> => {
    for (const run of kept.values()) {
      if (run.state === 'claimed') {
        await assist.submit({
          runId: run.id.value,
          runnerId: RUNNER.value,
          result: present(answerOf.get(run.id.value)),
        });
      }
    }
  };
  const bench = {
    passes: (ms: number) => {
      at += ms;
    },
    wakes: async () => {
      await wake.ofReplay(stopped.replay.id);
      await wake.ofSearch(stopped.search.id);
    },
    // Each server of these looks at what is due.
    looks: async (how: History['looks'] = 'one server looks') => {
      dies.forEach((each) => each(how === DIES));
      await Promise.all(
        servers
          .slice(0, how === 'two servers look at once' ? 2 : 1)
          .map(async (each) => {
            await each.processDue();
            await each.idle();
          }),
      );
      dies.forEach((each) => each(false));
    },
    // The orders queue their judges' runs, and the runs that were cancelled end their sessions.
    newsComes: async (atMost = sessions.events.length) => {
      for (const event of sessions.events.splice(0, atMost)) {
        if (event instanceof AssistSessionOrdered) {
          await assist.enqueueRun({
            runId: event.run.value,
            briefing: event.briefing,
            files: event.files,
            runsOn: event.runsOn,
          });
        }
      }
      for (const run of kept.values()) {
        if (run.state === 'cancelled') {
          await assist.runEnded({
            runId: run.id.value,
            failed: true,
            endedAt: clock.now(),
          });
        }
      }
    },
    claims: (atMost?: number) => {
      changed(
        'queued',
        (run) => {
          started += run.hasStarted ? 0 : 1;

          return run.claim(claimer(RUNNER, run.workspaceId.value), clock.now());
        },
        atMost,
      );
    },
    // As if the server had died before it ordered the last one.
    neverOrderedTheLast: () => {
      const last = present([...sessions.stored.keys()].pop());

      sessions.stored.delete(last);
      sessions.events.pop();
    },
    answers,
    ends,
    losesItsRunner: () => {
      at += LEASE_MS;
      changed('claimed', (run) => run.expireLease(clock.now()));
    },
    judgeIsSet: (set: boolean) => {
      judgeIsSet = set;
    },
    stop: (how: string) => {
      started = 0;
      stopped = STOPS[how].after();
    },
    after: (): Omit<After, 'overAtOnce'> => ({
      judging: row().hasPendingJob
        ? 'still waits'
        : (row().failure?.code ?? 'judged'),
      started,
      cancelled,
    }),
    waits: () => row().hasPendingJob,
    errors,
  };

  return bench;
};

type Bench = Awaited<ReturnType<typeof oneJudging>>;

const asked = async (bench: Bench): Promise<void> => {
  await bench.looks();
  await bench.newsComes();
  bench.passes(MINUTE_MS);
};

const REACHED: Readonly<Record<Standing, (bench: Bench) => Promise<void>>> = {
  'nobody asked the judge yet': async () => {},
  'its run is ordered and not queued yet': async (bench) => {
    await bench.looks();
    bench.passes(MINUTE_MS);
  },
  'its run is queued': asked,
  'its run is queued, and the team had no judge for a while': async (bench) => {
    await asked(bench);
    bench.judgeIsSet(false);
    await bench.looks();
    bench.judgeIsSet(true);
    bench.passes(10 * MINUTE_MS);
  },
  'its run is queued, and the server that looked died': async (bench) => {
    await bench.looks(DIES);
    await bench.newsComes();
    bench.passes(LEASE_MS);
  },
  'its run failed': async (bench) => {
    await asked(bench);
    bench.claims();
    await bench.ends(true);
  },
  'a runner has its run': async (bench) => {
    await asked(bench);
    bench.claims();
  },
  'a runner has one of its two runs': async (bench) => {
    await asked(bench);
    bench.claims(1);
  },
  'a runner has one of its two runs, and the other is ordered and not queued yet':
    async (bench) => {
      await bench.looks();
      await bench.newsComes(1);
      bench.claims();
      bench.passes(MINUTE_MS);
    },
  'one of its two runs gave its answer, and the other is queued': async (
    bench,
  ) => {
    await asked(bench);
    bench.claims(1);
    await bench.answers();
    await bench.ends(false);
  },
  'one of its two runs is queued, and the other is ordered and not queued yet':
    async (bench) => {
      await bench.looks();
      await bench.newsComes(1);
      bench.passes(MINUTE_MS);
    },
  'a runner has the first of its two runs, and the server died before it ordered the second':
    async (bench) => {
      await bench.looks(DIES);
      bench.neverOrderedTheLast();
      await bench.newsComes();
      bench.passes(LEASE_MS);
      bench.claims();
    },
  'a runner lost its run, which is queued again': async (bench) => {
    await asked(bench);
    bench.claims();
    bench.losesItsRunner();
  },
  'it gave its answer and its run goes on': async (bench) => {
    await asked(bench);
    bench.claims();
    await bench.answers();
  },
  'it gave its answer and its run ended': async (bench) => {
    await asked(bench);
    bench.claims();
    await bench.answers();
    await bench.ends(false);
  },
};

const ENOUGH_ROUNDS = 6;

oracleProperty({
  id: 'search-stopped-judgings',
  law: {
    statement:
      'Once nobody wants a search any more, as a person stopped it or the gate of a finished one, its searches were turned off, or the search of a pattern took its place, no judge starts any more on a replay that the stop cut short, or on one at its ceiling: after the next look its queued run is cancelled, once, and the judging ends as stopped before judging, with no other try and no error reported. A judge that a runner took before goes on to its end, though its run may be queued again after a lost runner, and its verdict counts. A judging that others read too goes on: a second judging, a mark of a judge proposal, the work people sent back. So does each judging where the search ended another way, where the replay did not end by it, or where a seed at its ceiling stands as the calibration of its station, but for the marks of the pattern claim, which no calibration reads. The comparison of the run with another one is read for its search alone, so it ends whenever that search is wanted no more, however its replay stands: neither of its two judges starts, and where a runner has just one of them, the other is cancelled, the comparison ends right then as stopped before judging, as no verdict can come any more, and that one ends its work. While one of them is ordered and its run not queued yet, the comparison waits to cancel that one too. None waits for ever.',
    authority:
      "judging-needed.ts: 'Nobody reads a replay that the stop of its search cut short, or one at its ceiling once its search is wanted no more, so its judgings that have not started are not needed. One at its ceiling that measured the station still stands as its calibration, which reads its judgings but not its marks of the pattern claim.' And: 'a second judging also reads the judge, a proposal’s marks prove the proposal, and own work is read by the next calibration too.' runs.port.ts of assist, at cancelUnstarted: 'Cancels the run while no runner ever took it; one that lost its runner and is queued again goes on.' work-change-judgings.service.ts, at withdrawn: 'a server that died after it asked for a session left that one behind.' And of comparisons: 'Two changes are compared side by side for the config pull request of their search alone: no page, check or other search reads the verdict.'",
    limits:
      'One judging of one run, or one comparison of it, and a runner that takes a judge only between two looks; one that takes it at the same moment is held off by the version of the run, as search-stops tries. A judge whose server dies while it looks has its answer lost, as before: here the judging then ends unjudged and asks no judge again. Two servers that both work one judging cannot be: the first leases it. That the wake comes sooner than the next look is in its own spec and the database test. The path through the database, the inbox and the money is in replay-stopped-judgings.e2e-spec.ts for judgings; for comparisons, the database and the inbox are in replay-stopped-comparisons.e2e-spec.ts, and no test checks their money.',
  },
  owns: [
    'src/contexts/replays/application/services/wake-unneeded-judgings.service.ts#WakeUnneededJudgings',
    'src/contexts/replays/domain/services/judging-needed.ts',
    'src/contexts/replays/application/services/judgings-needed.service.ts#JudgingsNeeded',
    'src/contexts/assist/application/services/assist-sessions.service.ts#AssistSessions.withdraw',
    'src/contexts/assist/infrastructure/acl/runs.adapter.ts#Runs.cancelUnstarted',
    'src/contexts/replays/domain/aggregates/change-judging.aggregate.ts#ChangeJudging.roundsSoFar',
    'src/contexts/replays/domain/aggregates/side-by-side-judging.aggregate.ts#SideBySideJudging.roundsSoFar',
    'src/contexts/replays/infrastructure/judging/assist-side-by-side-judge.ts#AssistSideBySideJudge.withdraw',
  ],
  histories,
  label: ({ asks, stop, standing, looks }) =>
    `${nameOf(asks)}; ${standing}; ${stop}; ${looks}`,
  model: (history): After => {
    const { starts, underWay, waits } = STANDINGS[history.standing];
    // The two of a comparison, but for the one a runner has.
    const judges =
      APART[history.standing] ?? (history.asks === COMPARISON ? 2 : 1);
    const forgotten =
      STOPS[history.stop].atCeiling &&
      history.asks !== COMPARISON &&
      PAID_BY_THE_REPLAY.includes(history.asks)
        ? FORGOTTEN_AT_CEILING[history.standing]
        : undefined;

    return isUnneeded(history)
      ? {
          judging:
            underWay && history.looks !== DIES
              ? 'judged'
              : 'stopped-before-judging',
          started: 0,
          cancelled: waits ? judges : 0,
          overAtOnce:
            history.looks === DIES || !WAITS_ON.includes(history.standing),
        }
      : forgotten === undefined
        ? {
            judging: 'judged',
            started: starts * judges,
            cancelled: 0,
            overAtOnce: null,
          }
        : {
            judging: 'stopped-before-judging',
            started: forgotten,
            cancelled: 0,
            overAtOnce: null,
          };
  },
  driver: noting(async (history: History, observe) => {
    const { asks, stop, standing, looks } = history;
    const bench = await oneJudging(asks);

    await REACHED[standing](bench);
    bench.stop(stop);

    await Promise.all([
      bench.looks(looks),
      ...(looks === WAKES ? [bench.wakes()] : []),
    ]);
    await bench.newsComes();
    bench.passes(looks === DIES ? LEASE_MS : MINUTE_MS);
    await bench.looks();

    const overAtOnce = isUnneeded(history) ? !bench.waits() : null;

    for (let round = 0; round < ENOUGH_ROUNDS; round += 1) {
      await bench.newsComes();
      bench.claims();
      await bench.answers();
      await bench.ends(false);
      bench.passes(LEASE_MS);
      await bench.looks();
    }

    observe('after', { ...bench.after(), overAtOnce } satisfies After);

    if (bench.errors.length > 0) {
      throw new Error(bench.errors.join('; '));
    }
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'after',
      'only a judge that is still needed starts',
      seen(observations, 'after'),
      expected,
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
      name: 'a judge starts all the same',
      law: 'only a judge that is still needed starts',
      history: { enumerated: 0 },
      corrupt: saying('after', {
        judging: 'judged',
        started: 1,
        cancelled: 0,
        overAtOnce: true,
      }),
    },
  ],
});
