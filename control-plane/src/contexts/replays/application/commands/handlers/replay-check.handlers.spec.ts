import { StartReplayCheckHandler } from '@replays/application/commands/handlers/start-replay-check.handler';
import { StopReplayCheckHandler } from '@replays/application/commands/handlers/stop-replay-check.handler';
import { StartReplayCheckCommand } from '@replays/application/commands/start-replay-check.command';
import { StopReplayCheckCommand } from '@replays/application/commands/stop-replay-check.command';
import type { ReplayCheckStartedOutcome } from '@replays/application/dto/replay-outcomes.dto';
import type { DependencyFactsPort } from '@replays/application/ports/dependency-facts.port';
import { judgesReading } from '@replays/application/ports/judges.fake-spec';
import type { PatternAimsPort } from '@replays/application/ports/pattern-aims.port';
import type {
  PatternSignalsPort,
  SignalRunsRequest,
} from '@replays/application/ports/pattern-signals.port';
import type {
  LiveStartingHook,
  PlannedHookReading,
  PlannedHooksPort,
} from '@replays/application/ports/planned-hooks.port';
import type { PullRequestHeadsPort } from '@replays/application/ports/pull-request-heads.port';
import type { SearchedPattern } from '@replays/application/ports/station-search-requests.port';
import { ReadReplayCheckHandler } from '@replays/application/queries/handlers/read-replay-check.handler';
import { ReadReplayCheckQuery } from '@replays/application/queries/read-replay-check.query';
import { AskedPushes } from '@replays/application/services/asked-pushes.service';
import { CheckEvaluations } from '@replays/application/services/check-evaluations.service';
import { EnsureCheckBaselines } from '@replays/application/services/ensure-check-baselines.service';
import type { RefreshReplaySets } from '@replays/application/services/refresh-replay-sets.service';
import {
  ACTOR,
  accessFor,
  CLOCK,
  calibrationsFor,
  FakePulledChanges,
  FakeSuppliers,
  IDS,
  InMemoryChecks,
  InMemoryReplays,
  liveFrom,
  PERSON,
  peopleWho,
  QUIET,
  refreshingAfterRefusedAsk,
  refreshingFor,
  snapshotsFor,
  TRANSACTION,
  withAcceptedChanges,
  STATION_VIEW,
} from '@replays/application/services/replays.fake-spec';
import { SearchReplaysToReuse } from '@replays/application/services/search-replays-to-reuse.service';
import { StartCheckReplays } from '@replays/application/services/start-check-replays.service';
import { StartWantedBaseline } from '@replays/application/services/start-wanted-baseline.service';
import { StopFailedChecks } from '@replays/application/services/stop-failed-checks.service';
import { StopSupersededChecks } from '@replays/application/services/stop-superseded-checks.service';
import type { ReplayCheck } from '@replays/domain/aggregates/replay-check.aggregate';
import { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { ReplayBaselineRequested } from '@replays/domain/events/replay-baseline-requested.event';
import { ReplayCheckStarted } from '@replays/domain/events/replay-check-started.event';
import { ReplayCheckStopRequested } from '@replays/domain/events/replay-check-stop-requested.event';
import { ReplayEntryConcluded } from '@replays/domain/events/replay-entry-concluded.event';
import {
  aSet,
  BY,
  candidateOf,
  HASHES,
  LIVE_FINGERPRINT,
  LIVE_HASHES,
  NOW,
  ranToEnd,
  replayedAs,
  replayFor,
  runIds,
  SEARCH_ID,
  sha256,
  slots,
  STATION,
} from '@replays/domain/replays.fake-spec';
import { noiseRegressionsOf } from '@replays/domain/services/regression-noise';
import { referenced } from '@replays/domain/value-objects/accepted-reference.fake-spec';
import type { PullRequestHead } from '@replays/domain/value-objects/asked-push.vo';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { CandidateScoring } from '@replays/domain/value-objects/candidate-scoring.vo';
import type { DependencyFacts } from '@replays/domain/value-objects/dependency-facts';
import { Money } from '@replays/domain/value-objects/money.vo';
import type { PlannedChangesInput } from '@replays/domain/value-objects/planned-changes.vo';
import { PlannedHookDocument } from '@replays/domain/value-objects/planned-hook-document.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { baselineRepeatsFor } from '@replays/domain/value-objects/replay-repeats';
import { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { ReplayedCandidate } from '@replays/domain/value-objects/replayed-candidate.vo';
import { ScoringHash } from '@replays/domain/value-objects/scoring-hash.vo';
import { SetUsers } from '@replays/domain/value-objects/set-users.vo';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { StationChanges } from '@replays/domain/value-objects/station-changes.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { StationHashes } from '@replays/domain/value-objects/station-hashes.vo';
import { A_TEAM_JUDGE } from '@replays/domain/value-objects/team-judge.fake-spec';
import { ApplicationError } from '@shared-kernel/application/errors/application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type {
  IdempotentCreate,
  IdempotentCreatesPort,
} from '@shared-kernel/application/ports/idempotent-creates.port';
import type {
  IdempotentLookup,
  IdempotentLookupsPort,
} from '@shared-kernel/application/ports/idempotent-lookups.port';
import { canonicalJson } from '@shared-kernel/domain/canonical-json';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const PLANNED = StationFingerprint.of('c'.repeat(64));

const PLANNED_HASHES = StationHashes.of({
  behaviour: '3'.repeat(64),
  scoring: '4'.repeat(64),
});

const CHECKED = CandidateScoring.of({
  checksChanges: true,
  judge: JudgeCriteria.of({ claims: [] }),
  rubricVersion: null,
});

// The checks already answered to a key; null forgets every key.
let answers: Map<string, string> | null = null;

const answeredTo = (create: IdempotentCreate): IdempotentLookup => {
  const createdId = answers?.get(create.key.value);

  return createdId === undefined
    ? { kind: 'new' }
    : { kind: 'already-created', createdId };
};

const FRESH: IdempotentCreatesPort = {
  reserve: async (create) => answeredTo(create),
  recordCreated: async (create, id) => {
    answers?.set(create.key.value, id);
  },
};

const LOOKUPS: IdempotentLookupsPort = {
  lookup: async (create) => answeredTo(create),
};

const PLAN = {
  key: 'build',
  name: 'Build',
  kind: 'work',
  prompt: 'Build it carefully.',
  check: 'true',
  runners: ['gpu'],
};

const threshold = (
  maxRegressions: number | null,
  ceiling = 30,
  ceilingSized = false,
) =>
  ReplayThreshold.of({
    maxRegressions,
    // R7-5: the check spends 30 in all, 7.5 on the change's 1 repeat and 22.5 on its baseline's 3.
    ceiling,
    currency: 'USD',
    minGain: 0.05,
    ceilingSized,
  });

let memory: InMemoryReplays;
let suppliers: FakeSuppliers;
let checks: InMemoryChecks;
let validated: { block: unknown; line: unknown }[];
let facts: DependencyFacts;
let asked: { station: string; hooks: readonly unknown[] }[];
let hookReadings: PlannedHookReading[];
let liveStartingHooks: LiveStartingHook[];
let pulled: FakePulledChanges;
let aimed: SearchedPattern | null;
// The runs that show the pattern, by run id.
let showing: Set<string>;
// The runs each scoring asked about, with the runs each was compared with.
let scoredRuns: SignalRunsRequest['runs'][];
const signals: PatternSignalsPort = {
  scored: async ({ runs }) => {
    scoredRuns.push(runs);

    return new Map(
      runs.map((each) => [
        each.runId,
        showing.has(each.runId) ? ('shown' as const) : ('clear' as const),
      ]),
    );
  },
};
const aims: PatternAimsPort = {
  ofPattern: async () => ({ kind: 'unknown' }),
  ofPullRequest: async () => aimed,
};

const texts = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter((each) => typeof each === 'string') : [];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const dependingOn = (block: unknown) => {
  const fields = isRecord(block) ? block : {};

  return {
    dependsOn: {
      harnessProfile:
        typeof fields.profile === 'string' ? fields.profile : null,
      skills: texts(fields.skills),
      tools: texts(fields.tools),
    },
    liveDependsOn: { harnessProfile: null, skills: [], tools: [] },
  };
};

const factsOf: DependencyFactsPort = {
  of: async (station, names, hooks) => {
    asked.push({
      station: `${station.teamKey}/${station.lineKey}/${station.stationKey}`,
      hooks,
    });
    return {
      ...facts,
      secrets: facts.secrets.filter((each) =>
        names.some((name) => name.equals(each.secret)),
      ),
    };
  },
};

const plannedHooksOf: PlannedHooksPort = {
  startingAt: async () => liveStartingHooks,
  read: async (_team, hooks) =>
    hooks.map(
      (hook) =>
        hookReadings.find((each) => each.key === hook.key) ?? {
          key: hook.key,
          problems: [],
          replayable: false,
          written: null,
        },
    ),
};

const errorOf = async (call: Promise<unknown>) =>
  call.then(
    () => {
      throw new Error('it was allowed');
    },
    (error: unknown) => {
      if (error instanceof ApplicationError) {
        return error.kind;
      }
      throw error;
    },
  );

const atVersion = (set: ReplaySet, version: number): ReplaySet =>
  ReplaySet.rehydrate({
    id: set.id,
    station: set.station,
    entries: set.entries,
    createdAt: set.createdAt,
    refreshedAt: set.refreshedAt,
    lastRefresh: set.lastRefresh,
    failedRefreshes: set.failedRefreshes,
    stationGoneAt: set.stationGoneAt,
    dropped: set.dropped,
    version,
  });

const keptAtStation = (set: ReplaySet = aSet(3)): ReplaySet => {
  set.pullEvents();
  memory.sets.set(set.id.value, set);

  return set;
};

const withOneRunMore = (set: ReplaySet): ReplaySet =>
  set.refresh(
    referenced({
      add: [
        {
          runId: RunId.of('original_9'),
          taskId: TaskId.of('task_9'),
          stationId: STATION.stationId,
          unreplayableReason: null,
          reason: null,
          endedAt: NOW,
        },
      ],
      remove: [],
    }),
    NOW,
    SetUsers.none(),
  );

const evaluations = () =>
  new CheckEvaluations(
    memory.replayRepository,
    memory.setRepository,
    signals,
    QUIET,
  );

const startingReplays = () =>
  new StartCheckReplays(
    checks,
    memory.replayRepository,
    memory.candidateRepository,
    memory.setRepository,
    snapshotsFor(memory, suppliers),
    calibrationsFor(memory, suppliers),
    IDS,
    CLOCK,
    TRANSACTION,
    judgesReading(),
  );

const superseding = (clock: ClockPort = CLOCK) =>
  new StopSupersededChecks(
    checks,
    memory.setRepository,
    memory.whileRunsStart(),
    evaluations(),
    clock,
    TRANSACTION,
  );

// What GitHub says of pull request 42 of the line's repository; null when it cannot be read.
let head: PullRequestHead | null = null;
let headIsRead = async () => {};
// The commits each commit was built on, newest first.
const COMMITS = {
  A: 'a'.repeat(40),
  B: 'b'.repeat(40),
  base: 'c'.repeat(40),
};
const HISTORY: Record<string, readonly string[]> = {
  [COMMITS.A]: ['0'.repeat(40)],
  [COMMITS.B]: ['0'.repeat(40)],
  [COMMITS.base]: ['0'.repeat(40)],
};

const NEVER_LATE = { sleep: () => new Promise<void>(() => {}) };

const headsOf: PullRequestHeadsPort = {
  isOnBaseOrDefault: async (_workspace, _pullRequest, commit) =>
    commit === COMMITS.base,
  headOf: async (_workspace, { repository, number }) => {
    const read = head;

    await headIsRead();
    if (
      repository.value !== STATION_VIEW.source?.repository.value ||
      number !== 42
    ) {
      throw new Error(`no pull request ${repository.value}#${number}`);
    }

    return read;
  },
  lastSharedBy: async (_workspace, _repository, one, other) => {
    const held = [other, ...(HISTORY[other] ?? [])];

    return (
      [one, ...(HISTORY[one] ?? [])].find((each) => held.includes(each)) ?? null
    );
  },
};

const start = async (
  station: unknown = PLAN,
  mayPlan: boolean | null = true,
  line?: unknown,
  clock: ClockPort = CLOCK,
  changed: PlannedChangesInput = {},
  key = 'key-1',
  commit: string | null = null,
  pullRequest = 42,
  refreshing: RefreshReplaySets | null = null,
): Promise<ReplayCheckStartedOutcome> => {
  for (const set of memory.sets.values()) {
    withAcceptedChanges(suppliers.insights, set);
  }

  const outcome = await new StartReplayCheckHandler(
    accessFor(memory, suppliers, mayPlan),
    peopleWho(mayPlan),
    suppliers.configs,
    snapshotsFor(memory, suppliers),
    new StartCheckReplays(
      checks,
      memory.replayRepository,
      memory.candidateRepository,
      memory.setRepository,
      snapshotsFor(memory, suppliers),
      calibrationsFor(memory, suppliers),
      IDS,
      clock,
      TRANSACTION,
      judgesReading(),
    ),
    superseding(clock),
    new AskedPushes(checks, headsOf, NEVER_LATE, QUIET),
    evaluations(),
    new SearchReplaysToReuse(
      memory.replayRepository,
      memory.candidateRepository,
    ),
    memory.setRepository,
    checks,
    FRESH,
    LOOKUPS,
    { sha256 },
    IDS,
    clock,
    TRANSACTION,
    QUIET,
    factsOf,
    plannedHooksOf,
    refreshing ?? refreshingFor(memory, suppliers, suppliers.insights, pulled),
    calibrationsFor(memory, suppliers),
    aims,
    judgesReading(),
  ).execute(
    new StartReplayCheckCommand(
      'team_1',
      {
        lineId: 'line_1',
        stationKey: 'build',
        station,
        line,
        changed,
        reference: { commit, pullRequest },
      },
      1,
      ACTOR,
      key,
    ),
  );

  for (const event of memory.events.slice()) {
    if (event instanceof ReplayCheckStarted) {
      await startingReplays().started(event);
    }
  }

  return outcome;
};

const read = (id: string, mayPlan: boolean | null = false) =>
  new ReadReplayCheckHandler(
    accessFor(memory, suppliers, mayPlan),
    suppliers.trialableRuns,
    checks,
    evaluations(),
  ).execute(new ReadReplayCheckQuery('team_1', id, PERSON));

const idOf = (started: ReplayCheckStartedOutcome): string => {
  if (started.outcome !== 'created') {
    throw new Error(`it was ${started.outcome}`);
  }

  return started.id;
};

const checkOf = (id: string): ReplayCheck => present(checks.stored.get(id));

const ownReplayOf = (id: string): ReplayId => present(checkOf(id).replayId);

const wantedBaselines = () =>
  memory.events.filter(
    (each): each is ReplayBaselineRequested =>
      each instanceof ReplayBaselineRequested,
  );

const plannedOtherwise =
  (): FakeSuppliers['configs']['validate'] =>
  async (_line, _station, block) => ({
    ok: true,
    fingerprint: PLANNED,
    hashes: StationHashes.of({
      behaviour: '5'.repeat(64),
      scoring: '4'.repeat(64),
    }),
    liveHashes: LIVE_HASHES,
    scoring: CHECKED,
    changedFrom: StationChanges.none(LIVE_FINGERPRINT),
    ...dependingOn(block),
    block: StationBlock.of(block),
  });

const startingBaselines = async (judges = judgesReading()) => {
  const starting = new StartWantedBaseline(
    checks,
    memory.setRepository,
    memory.replayRepository,
    memory.candidateRepository,
    CLOCK,
    TRANSACTION,
    judges,
  );

  for (const each of wantedBaselines()) {
    await starting.requested(each);
  }
};

const stop = (id: string, mayPlan: boolean | null = true) =>
  new StopReplayCheckHandler(
    accessFor(memory, suppliers, mayPlan),
    checks,
    memory.whileRunsStart(),
    evaluations(),
    CLOCK,
    TRANSACTION,
  ).execute(new StopReplayCheckCommand('team_1', id, ACTOR));

const finished = async (replayId: ReplayId, succeeds = true) => {
  const replay = present(memory.replays.get(replayId.value));

  memory.replays.set(
    replayId.value,
    replayedAs(replay, () => (succeeds ? 'completed' : 'failed')),
  );
};

beforeEach(() => {
  memory = new InMemoryReplays();
  answers = null;
  aimed = null;
  head = null;
  headIsRead = async () => {};
  showing = new Set();
  scoredRuns = [];
  suppliers = new FakeSuppliers();
  checks = new InMemoryChecks(memory.events);
  validated = [];
  facts = { hooks: [], onMarksAsPlanned: [], secrets: [] };
  asked = [];
  hookReadings = [];
  liveStartingHooks = [];
  pulled = new FakePulledChanges();
  suppliers.lines.threshold = threshold(1);
  suppliers.configs.live = async () => ({
    lineKey: 'delivery',
    block: StationBlock.of({
      key: 'build',
      name: 'Build',
      kind: 'work',
      prompt: 'Build it.',
      check: 'npm test',
      diffs: true,
    }),
    fingerprint: LIVE_FINGERPRINT,
    agentFingerprint: LIVE_FINGERPRINT,
    scoring: CHECKED,
    hashes: LIVE_HASHES,
    threshold: suppliers.lines.threshold,
    search: null,
    agent: null,
  });
  suppliers.configs.validate = async (_line, _station, block, line) => {
    validated.push({ block, line: line?.value ?? null });
    return {
      ok: true,
      fingerprint: PLANNED,
      hashes: PLANNED_HASHES,
      liveHashes: LIVE_HASHES,
      scoring: CHECKED,
      changedFrom: StationChanges.none(LIVE_FINGERPRINT),
      ...dependingOn(block),
      block: StationBlock.of(block),
    };
  };
});

describe('StartReplayCheckHandler', () => {
  it('replays a planned change over the station’s replay set, scored and placed as the live station is, under the live line’s threshold, wanting a baseline', async () => {
    const set = keptAtStation();
    const id = idOf(
      await start(PLAN, true, {
        repositories: [{ name: 'acme/api', image: 'ghcr.io/acme/api:next' }],
      }),
    );
    const check = checkOf(id);
    const replay = memory.replays.get(check.replayId?.value ?? '');
    const candidate = present(memory.candidates.get(check.candidateId.value));

    expect(validated).toEqual([
      {
        block: {
          key: 'build',
          name: 'Build',
          kind: 'work',
          prompt: 'Build it carefully.',
          check: 'npm test',
          diffs: true,
        },
        line: {
          repositories: [{ name: 'acme/api', image: 'ghcr.io/acme/api:next' }],
        },
      },
    ]);
    expect(check.scoringPinnedToLive).toEqual(['check', 'runners']);
    expect(check.attempt).toBe(1);
    expect(check.setEntries).toBe(set.digestOfEntries(sha256));
    expect(check.threshold.maxRegressions).toBe(1);
    expect(replay?.ceiling.amount).toBe(7.5);
    expect(replay?.unpricedRate?.amount).toBe(2.5);
    expect(wantedBaselines()[0]?.unpricedRate?.amount).toBe(2.5);
    expect(replay?.scoringHash).toBe(PLANNED_HASHES.scoring);
    expect(candidate.kind).toBe('planned');
    expect(candidate.line?.repositories).toEqual([
      { name: 'acme/api', image: 'ghcr.io/acme/api:next' },
    ]);
    expect(wantedBaselines()).toHaveLength(1);
    expect(
      memory.events.some((each) => each instanceof ReplayCheckStarted),
    ).toBe(true);
  });

  it('answers the check a change already has while it runs, passed or failed on the same set runs and threshold, even once the set was renamed', async () => {
    const set = keptAtStation();
    const first = idOf(await start());

    expect(await start()).toEqual({ outcome: 'reused', id: first });

    memory.sets.set(set.id.value, atVersion(set, set.version + 3));
    expect(await start()).toEqual({ outcome: 'reused', id: first });
    expect(checks.stored.size).toBe(1);
  });

  it('starts one check when two ask for the same change at once, and keeps no config for the other', async () => {
    keptAtStation();
    const { add } = memory.candidateRepository;
    const other: ReplayCheckStartedOutcome[] = [];
    vi.spyOn(memory.candidateRepository, 'add').mockImplementationOnce(
      async (candidate) => {
        other.push(await start());
        await add(candidate);
      },
    );

    const late = await start();
    const first = idOf(present(other[0]));

    expect(late).toEqual({ outcome: 'reused', id: first });
    expect(checks.stored.size).toBe(1);
    expect(
      [...memory.replays.values()].filter((each) => !each.baseline),
    ).toHaveLength(1);
    expect(
      [...memory.candidates.values()].filter((each) => each.kind === 'planned'),
    ).toHaveLength(1);
  });

  it('finds the check another started at once on a set that gained a run since this one read it', async () => {
    const set = keptAtStation();
    const { add } = memory.candidateRepository;
    const other: ReplayCheckStartedOutcome[] = [];
    vi.spyOn(memory.candidateRepository, 'add').mockImplementationOnce(
      async (candidate) => {
        memory.sets.set(set.id.value, withOneRunMore(set));
        other.push(await start());
        await add(candidate);
      },
    );

    const late = await start();

    expect(late).toEqual({
      outcome: 'reused',
      id: idOf(present(other[0])),
    });
    expect(checks.stored.size).toBe(1);
  });

  it('starts another attempt once the earlier one is undecided, the threshold changed, or the set changed', async () => {
    const set = keptAtStation();
    const first = idOf(await start());

    memory.replays.set(
      ownReplayOf(first).value,
      present(memory.replays.get(ownReplayOf(first).value)).stop(
        NOW,
        BY,
        'search-ended',
      ),
    );
    const second = idOf(await start());
    expect(second).not.toBe(first);
    expect(checkOf(second).attempt).toBe(2);

    suppliers.lines.threshold = threshold(3);
    const third = idOf(await start());
    expect(checkOf(third).attempt).toBe(3);

    memory.sets.set(set.id.value, withOneRunMore(set));
    const fourth = idOf(await start());
    expect(checkOf(fourth).attempt).toBe(4);
    expect(await start()).toEqual({ outcome: 'reused', id: fourth });
  });

  describe('asked again with the same Idempotency-Key', () => {
    const replayed = (id: string) => ({
      outcome: 'created',
      id,
      replayed: true,
    });
    const spent = (replayId: ReplayId) => {
      const replay = present(memory.replays.get(replayId.value));

      memory.replays.set(
        replayId.value,
        replay.spentSoFarAt(Money.of(2, 'USD'), Money.of(1, 'USD'), NOW),
      );
    };

    beforeEach(() => {
      answers = new Map();
      keptAtStation();
    });

    it('starts one new check once the line raised the ceiling that left the first undecided, and answers that one from then on', async () => {
      const first = idOf(await start());
      spent(ownReplayOf(first));

      expect(await start()).toEqual(replayed(first));

      suppliers.lines.threshold = threshold(1, 60);
      const second = await start();
      expect(second).toMatchObject({ outcome: 'created', replayed: false });
      expect(idOf(second)).not.toBe(first);
      expect(checkOf(idOf(second)).threshold.ceiling.amount).toBe(60);
      expect(await start()).toEqual(replayed(idOf(second)));

      spent(ownReplayOf(idOf(second)));
      expect(await start()).toEqual(replayed(idOf(second)));

      suppliers.lines.threshold = threshold(1, 90);
      const third = idOf(await start());
      expect(checkOf(third).attempt).toBe(3);
      expect(await start()).toEqual(replayed(third));
      expect(checks.stored.size).toBe(3);
    });

    it('starts a new check when the ceiling stopped the baseline the check started', async () => {
      const first = idOf(await start());
      await startingBaselines();
      await finished(ownReplayOf(first));
      const baseline = present(
        [...memory.replays.values()].find((each) => each.baseline),
      );
      spent(baseline.id);

      suppliers.lines.threshold = threshold(1, 60);
      expect(idOf(await start())).not.toBe(first);
    });

    it.each([
      ['lowered', () => threshold(1, 20)],
      ['left to Spotlight to size', () => threshold(1, 60, true)],
      ['kept, and only the limit changed', () => threshold(3)],
      ['gone with the line’s replay_check', () => null],
    ])(
      'answers the undecided check when the ceiling is %s',
      async (_how, changed) => {
        const first = idOf(await start());
        spent(ownReplayOf(first));

        suppliers.lines.threshold = changed();
        expect(await start()).toEqual(replayed(first));
      },
    );

    it('answers the check it has when a raised ceiling was not what left it undecided', async () => {
      const first = idOf(await start());
      suppliers.lines.threshold = threshold(1, 60);
      expect(await start()).toEqual(replayed(first));

      memory.replays.set(
        ownReplayOf(first).value,
        present(memory.replays.get(ownReplayOf(first).value)).stop(
          NOW,
          BY,
          'search-ended',
        ),
      );
      expect(await start()).toEqual(replayed(first));

      checks.stored.delete(first);
      expect(await start()).toEqual(replayed(first));
    });
  });

  it('sizes a regression limit the line leaves unwritten to the A/A noise on the set’s tasks, at the most the standard allows before a reading (R11-F16)', async () => {
    const set = keptAtStation();

    suppliers.lines.threshold = threshold(null);

    const check = checkOf(idOf(await start()));

    expect(check.threshold.maxRegressions).toBe(
      noiseRegressionsOf(
        {
          discordance: CalibrationStandard.of({ refuses: false })
            .maxDiscordance,
          repeats: {
            candidate: check.repeats,
            seed: baselineRepeatsFor(check.repeats),
          },
        },
        set.entries.length,
      ),
    );
  });

  it('replays what the judge asks now, though a search was asked for and refused just before', async () => {
    const set = keptAtStation();

    idOf(
      await start(
        PLAN,
        true,
        undefined,
        CLOCK,
        {},
        'key-1',
        null,
        42,
        await refreshingAfterRefusedAsk(memory, suppliers, 'original_0'),
      ),
    );

    expect(
      memory.sets.get(set.id.value)?.referenceOf(RunId.of('original_0'))
        ?.question,
    ).toBe('handover');
  });

  it('re-pins the set before it starts, as a station change test does, once an entry pinned with no change has one', async () => {
    const set = keptAtStation();
    const first = idOf(await start());
    const stacksOfFirst = () =>
      present(memory.sets.get(set.id.value)).referenceOf(RunId.of('original_0'))
        ?.stacks;

    pulled.pushed.set('accepted_original_0', ['cs_fix']);
    expect(await start()).toEqual({ outcome: 'reused', id: first });
    expect(stacksOfFirst()).toEqual([]);

    memory.replays.set(
      ownReplayOf(first).value,
      present(memory.replays.get(ownReplayOf(first).value)).stop(
        NOW,
        BY,
        'search-ended',
      ),
    );
    const second = idOf(await start());
    const refreshed = present(memory.sets.get(set.id.value));

    expect(stacksOfFirst()).toEqual(['cs_fix']);
    expect(refreshed.runs).toEqual(expect.arrayContaining([...set.runs]));
    expect(refreshed.runs).toHaveLength(set.runs.length);
    expect(checkOf(second).setEntries).toBe(refreshed.digestOfEntries(sha256));
    expect(checkOf(second).setEntries).not.toBe(checkOf(first).setEntries);
  });

  it('never points two checks at a baseline that will not exist: the second waits for the first one’s, and both compare against it', async () => {
    keptAtStation();
    const one = idOf(await start());
    suppliers.configs.validate = async (_line, _station, block) => ({
      ok: true,
      fingerprint: PLANNED,
      hashes: StationHashes.of({
        behaviour: '5'.repeat(64),
        scoring: '6'.repeat(64),
      }),
      liveHashes: LIVE_HASHES,
      scoring: CHECKED,
      changedFrom: StationChanges.none(LIVE_FINGERPRINT),
      ...dependingOn(block),
      block: StationBlock.of(block),
    });
    const two = idOf(await start({ ...PLAN, prompt: 'Build it twice.' }));

    expect(wantedBaselines()).toHaveLength(2);
    expect((await read(two)).result).toBe('running');

    await startingBaselines();

    const baselines = [...memory.replays.values()].filter(
      (each) => each.baseline,
    );
    expect(baselines).toHaveLength(1);
    expect(baselines[0]?.unpricedRate?.amount).toBe(2.5);
    expect((await read(one)).baselineReplayId).toBe(baselines[0]?.id.value);
    expect((await read(two)).baselineReplayId).toBe(baselines[0]?.id.value);

    await finished(baselines[0].id);
    await finished(ownReplayOf(two), false);
    expect((await read(two)).result).toBe('failed');
  });

  it('wants a new baseline when the set’s baseline replayed a live config that has since changed', async () => {
    const set = keptAtStation();
    const stale = memory.candidates.size;
    const old = await snapshotsFor(memory, suppliers).taken(set);
    const staleLive = Replay.start({
      judge: A_TEAM_JUDGE,
      id: ReplayId.of('replay_stale'),
      set: set.snapshot,
      candidate: ReplayedCandidate.of({
        id: old.id,
        stationId: set.station.stationId,
        isLive: true,
        isOracle: false,
        basedOn: old.basedOn,
        checksChanges: true,
        rubricVersion: null,
        scoringHash: ScoringHash.of('9'.repeat(64)),
      }),
      baseline: true,
      ceiling: Money.ceiling(5, 'USD'),
      at: NOW,
      by: BY,
    });
    staleLive.pullEvents();
    memory.replays.set(
      'replay_stale',
      replayedAs(staleLive, () => 'completed'),
    );

    const id = idOf(await start());

    expect(stale).toBe(0);
    expect(wantedBaselines()).toHaveLength(1);
    expect((await read(id)).baselineReplayId).toBeNull();
  });

  it('rejects a line with no replay_check', async () => {
    keptAtStation();
    suppliers.lines.threshold = null;

    expect(await errorOf(start())).toBe('conflict');
    expect(checks.stored.size).toBe(0);
  });

  it('refuses, starting nothing, when its ceiling cannot pay for the paired tasks the gain test needs (R7-5)', async () => {
    keptAtStation();
    // 3 tasks, the change once and its baseline 3 times, at 2.5 a run with half again for headroom: 45, over the 30 ceiling.
    memory.liveRunsOfConfig = {
      onConfig: 3,
      onOtherConfigs: 0,
      latestCosts: [2.5, 2.5, 2.5].map((each) => Money.of(each, 'USD')),
      newestAt: null,
    };

    expect(await start()).toMatchObject({
      outcome: 'ceiling-too-low',
      ceiling: Money.of(30, 'USD'),
      needed: Money.of(45, 'USD'),
      judging: null,
      raise: {
        ceiling: 'replay_check',
        from: Money.of(30, 'USD'),
        to: Money.ceiling(45, 'USD'),
      },
    });
    expect(checks.stored.size).toBe(0);

    memory.liveRunsOfConfig = {
      onConfig: 3,
      onOtherConfigs: 0,
      latestCosts: [1, 1, 1].map((each) => Money.of(each, 'USD')),
      newestAt: null,
    };

    expect(await start()).toMatchObject({ outcome: 'created' });
  });

  it('sizes its ceiling from the check’s plan when the line leaves the replay_check ceiling out (R11 F1)', async () => {
    keptAtStation();
    suppliers.lines.threshold = ReplayThreshold.of({
      maxRegressions: 1,
      ceiling: 10,
      currency: 'USD',
      minGain: 0.05,
      ceilingSized: true,
    });
    // 3 tasks, the change once and its baseline 3 times, at 2.5 a run: 30, and 45 with half again for headroom.
    memory.liveRunsOfConfig = {
      onConfig: 3,
      onOtherConfigs: 0,
      latestCosts: [2.5, 2.5, 2.5].map((each) => Money.of(each, 'USD')),
      newestAt: null,
    };

    expect(checkOf(idOf(await start())).threshold.ceiling).toEqual(
      Money.ceiling(45, 'USD'),
    );
  });

  it('says there are no runs to replay, starting nothing, when the station has no replay set yet', async () => {
    keptAtStation();
    memory.sets.clear();

    expect(await start()).toEqual({
      outcome: 'no-runs-to-replay',
      stationKey: 'build',
      set: 'none',
    });
    expect(checks.stored.size).toBe(0);
  });

  it('still says there is nothing to replay, or what the line would not take, at a station with no replay set yet', async () => {
    const problem = ConfigurationProblem.of({
      path: '',
      at: FieldPath.of(['station', 'effort']),
      reason: 'is low, medium, high, xhigh or max',
    });
    suppliers.configs.validate = async (_line, _station, block) => ({
      ok: true,
      fingerprint: LIVE_FINGERPRINT,
      hashes: LIVE_HASHES,
      liveHashes: LIVE_HASHES,
      scoring: CHECKED,
      changedFrom: StationChanges.none(LIVE_FINGERPRINT),
      ...dependingOn(block),
      block: StationBlock.of(block),
    });

    expect((await start()) as { outcome: string }).toMatchObject({
      outcome: 'unchanged',
    });

    suppliers.configs.validate = async () => ({
      ok: false,
      problems: [problem],
    });

    expect(await start()).toEqual({ outcome: 'invalid', problems: [problem] });
    expect(checks.stored.size).toBe(0);
  });

  it('says there are no runs to replay when the station’s replay set is empty', async () => {
    keptAtStation(aSet(0));

    expect(await start()).toEqual({
      outcome: 'no-runs-to-replay',
      stationKey: 'build',
      set: 'empty',
    });
    expect(checks.stored.size).toBe(0);
  });

  it('names each problem of a planned station the line would not take', async () => {
    keptAtStation();
    const problem = ConfigurationProblem.of({
      path: '',
      at: FieldPath.of(['station', 'effort']),
      reason: 'is low, medium, high, xhigh or max',
    });
    suppliers.configs.validate = async () => ({
      ok: false,
      problems: [problem],
    });

    expect(await start()).toEqual({ outcome: 'invalid', problems: [problem] });
  });

  it('says there is nothing to replay when the plan changes nothing about how the station runs', async () => {
    keptAtStation();
    suppliers.configs.validate = async (_line, _station, block) => ({
      ok: true,
      fingerprint: LIVE_FINGERPRINT,
      hashes: LIVE_HASHES,
      liveHashes: LIVE_HASHES,
      scoring: CHECKED,
      changedFrom: StationChanges.none(LIVE_FINGERPRINT),
      ...dependingOn(block),
      block: StationBlock.of(block),
    });

    expect(await start()).toEqual({
      outcome: 'unchanged',
      scoringPinnedToLive: ['check', 'runners'],
    });
  });

  it('leaves a change undecided, starting nothing, when the plan also changes what the station depends on', async () => {
    keptAtStation();
    const notify = { key: 'notify', lines: [], stations: ['build'] };
    facts = {
      hooks: [{ key: 'notify', integrations: [] }],
      onMarksAsPlanned: [],
      secrets: [
        { secret: SecretName.of('API_KEY'), carrier: 'skill', key: 'tdd' },
        { secret: SecretName.of('OTHER_KEY'), carrier: 'skill', key: 'other' },
      ],
    };

    expect(
      await start({ ...PLAN, skills: ['tdd'] }, true, undefined, CLOCK, {
        secrets: ['OTHER_KEY', 'API_KEY'],
        skills: ['tdd', 'review'],
        hooks: [notify],
      }),
    ).toEqual({
      outcome: 'dependency-changed',
      changed: [
        { kind: 'skill', key: 'tdd' },
        { kind: 'hook', key: 'notify' },
        { kind: 'secret', key: 'API_KEY' },
      ],
    });
    expect(asked).toEqual([
      {
        station: 'core/delivery/build',
        hooks: [{ ...notify, definition: null, removed: false }],
      },
    ]);
    expect(memory.events).toEqual([]);
  });

  it('leaves a change undecided when the plan also changes what the station depends on, at a station with no replay set yet', async () => {
    facts = {
      hooks: [],
      onMarksAsPlanned: [],
      secrets: [
        { secret: SecretName.of('API_KEY'), carrier: 'skill', key: 'tdd' },
      ],
    };

    expect(
      await start({ ...PLAN, skills: ['tdd'] }, true, undefined, CLOCK, {
        secrets: ['API_KEY'],
      }),
    ).toEqual({
      outcome: 'dependency-changed',
      changed: [{ kind: 'secret', key: 'API_KEY' }],
    });
    expect(checks.stored.size).toBe(0);
  });

  it('leaves a change undecided when the plan changes only what the unchanged station depends on', async () => {
    keptAtStation();
    suppliers.configs.validate = async (_line, _station, block) => ({
      ok: true,
      fingerprint: LIVE_FINGERPRINT,
      hashes: LIVE_HASHES,
      liveHashes: LIVE_HASHES,
      scoring: CHECKED,
      changedFrom: StationChanges.none(LIVE_FINGERPRINT),
      ...dependingOn(block),
      block: StationBlock.of(block),
    });

    expect(
      await start({ ...PLAN, profile: 'careful' }, true, undefined, CLOCK, {
        harnessProfiles: ['careful'],
      }),
    ).toEqual({
      outcome: 'dependency-changed',
      changed: [{ kind: 'harness-profile', key: 'careful' }],
    });
  });

  it('checks a change as usual when nothing else the plan changes reaches the station', async () => {
    keptAtStation();

    expect(
      (
        await start(PLAN, true, undefined, CLOCK, {
          harnessProfiles: ['careful'],
          hooks: [],
        })
      ).outcome,
    ).toBe('created');
    expect(asked).toHaveLength(1);
  });

  it('replays a planned hook a replay can run, even when the station itself is unchanged, and keeps it with the candidate', async () => {
    keptAtStation();
    suppliers.configs.validate = async (_line, _station, block) => ({
      ok: true,
      fingerprint: LIVE_FINGERPRINT,
      hashes: LIVE_HASHES,
      liveHashes: LIVE_HASHES,
      scoring: CHECKED,
      changedFrom: StationChanges.none(LIVE_FINGERPRINT),
      ...dependingOn(block),
      block: StationBlock.of(block),
    });
    const definition = {
      key: 'extract',
      on: 'run.starting',
      steps: [{ name: 'read', call: 'clairic.extract', with: {} }],
    };
    facts = {
      hooks: [{ key: 'extract', integrations: ['clairic'] }],
      onMarksAsPlanned: [],
      secrets: [],
    };
    hookReadings = [
      {
        key: 'extract',
        problems: [],
        replayable: true,
        written: JSON.stringify(definition),
      },
    ];

    const id = idOf(
      await start(PLAN, true, undefined, CLOCK, {
        hooks: [
          { key: 'extract', lines: [], stations: ['build'], definition },
          {
            key: 'elsewhere',
            lines: ['incident'],
            stations: [],
            removed: true,
          },
        ],
      }),
    );
    const candidate = await memory.candidateRepository.find(
      checkOf(id).candidateId,
    );

    expect(candidate?.hooks.hooks).toEqual([
      {
        key: 'extract',
        definition: PlannedHookDocument.of('extract', definition),
        removed: false,
      },
    ]);
    expect(candidate?.hashes.runsAs(LIVE_HASHES)).toBe(false);
  });

  it('folds the live run.starting hooks at the station into both behaviour hashes', async () => {
    keptAtStation();
    const written = JSON.stringify({ key: 'brief', on: 'run.starting' });
    liveStartingHooks = [{ key: 'brief', written }];
    const digest = (behaviour: string) =>
      sha256(`${behaviour}\n${canonicalJson({ brief: written })}`);

    const id = idOf(await start(PLAN));
    const candidate = await memory.candidateRepository.find(
      checkOf(id).candidateId,
    );

    expect(candidate?.hashes.behaviour).toBe(digest(PLANNED_HASHES.behaviour));
    expect(checkOf(id).liveHashes.behaviour).toBe(
      digest(LIVE_HASHES.behaviour),
    );
  });

  it('hashes a planned run.starting hook written as the live one the same as the live one', async () => {
    keptAtStation();
    const written = JSON.stringify({ on: 'run.starting', steps: [] });
    liveStartingHooks = [{ key: 'brief', written }];
    facts = {
      hooks: [{ key: 'brief', integrations: [] }],
      onMarksAsPlanned: [],
      secrets: [],
    };
    hookReadings = [{ key: 'brief', problems: [], replayable: true, written }];
    const digest = (behaviour: string) =>
      sha256(`${behaviour}\n${canonicalJson({ brief: written })}`);

    const id = idOf(
      await start(PLAN, true, undefined, CLOCK, {
        hooks: [
          {
            key: 'brief',
            lines: [],
            stations: ['build'],
            definition: { steps: [], on: 'run.starting', key: 'brief' },
          },
        ],
      }),
    );
    const candidate = await memory.candidateRepository.find(
      checkOf(id).candidateId,
    );

    expect(candidate?.hashes.behaviour).toBe(digest(PLANNED_HASHES.behaviour));
    expect(checkOf(id).liveHashes.behaviour).toBe(
      digest(LIVE_HASHES.behaviour),
    );
  });

  it('leaves the change unchanged when a planned run.starting hook is written as the live one, at an unchanged station', async () => {
    keptAtStation();
    suppliers.configs.validate = async (_line, _station, block) => ({
      ok: true,
      fingerprint: LIVE_FINGERPRINT,
      hashes: LIVE_HASHES,
      liveHashes: LIVE_HASHES,
      scoring: CHECKED,
      changedFrom: StationChanges.none(LIVE_FINGERPRINT),
      ...dependingOn(block),
      block: StationBlock.of(block),
    });
    const written = JSON.stringify({ on: 'run.starting', steps: [] });
    liveStartingHooks = [{ key: 'brief', written }];
    facts = {
      hooks: [{ key: 'brief', integrations: [] }],
      onMarksAsPlanned: [],
      secrets: [],
    };
    hookReadings = [{ key: 'brief', problems: [], replayable: true, written }];

    expect(
      await start(PLAN, true, undefined, CLOCK, {
        hooks: [
          {
            key: 'brief',
            lines: [],
            stations: ['build'],
            definition: { steps: [], on: 'run.starting', key: 'brief' },
          },
        ],
      }),
    ).toMatchObject({ outcome: 'unchanged' });
    expect(checks.stored.size).toBe(0);
  });

  it('refuses a planned hook that does not compile, naming each problem', async () => {
    keptAtStation();
    const problem = ConfigurationProblem.of({
      path: 'hooks/extract',
      at: FieldPath.of(['steps', '0', 'call']),
      reason:
        'names a tool as the integration and the tool, as in grafana.search',
    });
    hookReadings = [
      { key: 'extract', problems: [problem], replayable: false, written: null },
    ];

    expect(
      await start(PLAN, true, undefined, CLOCK, {
        hooks: [
          {
            key: 'extract',
            lines: [],
            stations: [],
            definition: { key: 'extract', on: 'run.starting', steps: [] },
          },
        ],
      }),
    ).toEqual({ outcome: 'invalid', problems: [problem] });
    expect(checks.stored.size).toBe(0);
  });

  it('lets only those who may plan start a check', async () => {
    keptAtStation();
    expect(await start(PLAN, false)).toEqual({
      outcome: 'forbidden',
      act: 'plan',
    });
  });
});

describe('StopReplayCheckHandler', () => {
  const replayOf = (id: string | null) =>
    present(memory.replays.get(present(id)));

  it('stops a running check’s replay and the baseline it started, leaving it undecided because someone asked, and records who', async () => {
    keptAtStation();
    const id = idOf(await start());
    await startingBaselines();
    const baseline = present((await read(id)).baselineReplayId);

    expect(await stop(id)).toEqual({ outcome: 'updated', id });

    expect(replayOf(ownReplayOf(id).value).stoppedBecause).toBe('requested');
    expect(replayOf(baseline).stoppedBecause).toBe('requested');
    expect(await read(id)).toMatchObject({
      result: 'undecided',
      undecidedBecause: 'stopped',
      candidate: {
        state: 'stopped',
        stoppedBecause: 'requested',
        progress: { runsPlanned: 3, runsEnded: 3, runsInFlight: 0 },
      },
      baseline: { state: 'stopped', stoppedBecause: 'requested' },
    });

    const requested = memory.events.filter(
      (each) => each instanceof ReplayCheckStopRequested,
    );
    expect(requested).toHaveLength(1);
    expect(requested[0]?.change.by.actor).toBe(ACTOR);
  });

  it('keeps a baseline another running check still measures against', async () => {
    keptAtStation();
    const one = idOf(await start());
    suppliers.configs.validate = async (_line, _station, block) => ({
      ok: true,
      fingerprint: PLANNED,
      hashes: StationHashes.of({
        behaviour: '5'.repeat(64),
        scoring: '6'.repeat(64),
      }),
      liveHashes: LIVE_HASHES,
      scoring: CHECKED,
      changedFrom: StationChanges.none(LIVE_FINGERPRINT),
      ...dependingOn(block),
      block: StationBlock.of(block),
    });
    const two = idOf(await start({ ...PLAN, prompt: 'Build it twice.' }));
    await startingBaselines();
    const baseline = present((await read(one)).baselineReplayId);

    await stop(one);

    expect(replayOf(baseline).current).toBe('queued');
    expect((await read(one)).undecidedBecause).toBe('stopped');
    expect((await read(two)).result).toBe('running');
  });

  it('stops waiting for a baseline that has not come', async () => {
    keptAtStation();
    const id = idOf(await start());

    await stop(id);

    expect(checkOf(id).baseline).toBe('unavailable');
    expect((await read(id)).result).toBe('undecided');
  });

  // As between the check's start and the delivery that starts its replay.
  const beforeItsReplay = async (): Promise<string> => {
    keptAtStation();
    const id = idOf(await start());

    memory.replays.clear();

    return id;
  };

  const startedChecks = () =>
    memory.events.filter(
      (each): each is ReplayCheckStarted => each instanceof ReplayCheckStarted,
    );

  it('starts nothing for a check stopped before its replay exists', async () => {
    const id = await beforeItsReplay();

    await stop(id);
    for (const event of startedChecks()) {
      await startingReplays().started(event);
    }

    expect(memory.replays.size).toBe(0);
    expect((await read(id)).undecidedBecause).toBe('stopped');
  });

  it('starts nothing for a check stopped while its replay is about to start', async () => {
    const id = await beforeItsReplay();
    const { find } = memory.candidateRepository;
    let stopped = false;
    vi.spyOn(memory.candidateRepository, 'find').mockImplementation(
      async (candidate) => {
        if (!stopped) {
          stopped = true;
          await stop(id);
        }

        return find(candidate);
      },
    );

    for (const event of startedChecks()) {
      await startingReplays().started(event);
    }

    expect(stopped).toBe(true);
    expect(memory.replays.size).toBe(0);
  });

  it('starts no baseline for a check stopped before the baseline it asked for exists, and keeps no config for it', async () => {
    keptAtStation();
    const id = idOf(await start());
    const wanted = present(wantedBaselines()[0]);

    expect(memory.candidates.has(wanted.candidateId.value)).toBe(true);

    await stop(id);
    await startingBaselines();

    expect([...memory.replays.values()].some((each) => each.baseline)).toBe(
      false,
    );
    expect(memory.candidates.has(wanted.candidateId.value)).toBe(false);
  });

  it('starts no baseline while the team has no judge, and keeps no config for it', async () => {
    keptAtStation();
    await start();
    const wanted = present(wantedBaselines()[0]);

    await startingBaselines(judgesReading(() => ({ status: 'unset' })));

    expect(memory.replays.has(wanted.baselineId.value)).toBe(false);
    expect(memory.candidates.has(wanted.candidateId.value)).toBe(false);
  });

  it('starts the baseline of a replay that no check started', async () => {
    keptAtStation();
    await start();
    const wanted = present(wantedBaselines()[0]);
    checks.stored.clear();

    await startingBaselines();

    expect(memory.replays.get(wanted.baselineId.value)?.baseline).toBe(true);
  });

  it('lets only those who may plan stop a check, and refuses one that has ended', async () => {
    keptAtStation();
    const id = idOf(await start());

    expect(await stop(id, false)).toEqual({
      outcome: 'forbidden',
      act: 'plan',
    });
    expect(await errorOf(stop(id, null))).toBe('not-found');

    await stop(id);

    expect(await errorOf(stop(id))).toBe('conflict');
  });
});

describe('EnsureCheckBaselines', () => {
  const ensuring = () =>
    new EnsureCheckBaselines(
      checks,
      evaluations(),
      memory.setRepository,
      memory.replayRepository,
      suppliers.configs,
      snapshotsFor(memory, suppliers),
      calibrationsFor(memory, suppliers),
      IDS,
      CLOCK,
      TRANSACTION,
      QUIET,
      judgesReading(),
    ).processDue();

  const baselines = () =>
    [...memory.replays.values()].filter((each) => each.baseline);

  it('starts the baseline a check waits for when the one it wanted never came, then notes it found one', async () => {
    keptAtStation();
    const id = idOf(await start());

    expect(baselines()).toHaveLength(0);

    await ensuring();
    expect(baselines()).toHaveLength(1);
    expect(baselines()[0]?.repeats).toBe(3);
    expect(baselines()[0]?.ceiling.amount).toBe(22.5);
    expect(checkOf(id).baseline).toBe('awaiting');

    await ensuring();
    expect(checkOf(id).baseline).toBe('found');
    expect(baselines()).toHaveLength(1);
    expect((await read(id)).baselineReplayId).toBe(baselines()[0]?.id.value);
  });

  it('gives up on a baseline once the live config has moved on before one came, leaving the check undecided', async () => {
    keptAtStation();
    const id = idOf(await start());
    const live = await liveFrom(suppliers.configs)();
    suppliers.configs.live = async () => ({
      ...live,
      hashes: StationHashes.of({
        behaviour: '7'.repeat(64),
        scoring: '8'.repeat(64),
      }),
    });

    await ensuring();
    await finished(ownReplayOf(id));

    expect(baselines()).toHaveLength(0);
    expect(checkOf(id).baseline).toBe('unavailable');
    expect(await read(id)).toMatchObject({
      result: 'undecided',
      undecidedBecause: 'no-baseline',
    });
  });

  it('starts no baseline for a check whose replay stopped, which reads as stopped', async () => {
    keptAtStation();
    const id = idOf(await start());
    const replay = present(memory.replays.get(ownReplayOf(id).value));
    await memory.replayRepository.save(replay.stop(NOW, BY, 'search-ended'));

    await ensuring();

    expect(baselines()).toHaveLength(0);
    expect(checkOf(id).baseline).toBe('unavailable');
    expect(await read(id)).toMatchObject({
      result: 'undecided',
      undecidedBecause: 'stopped',
    });
  });

  it('starts no baseline for a check stopped while its live config is read', async () => {
    keptAtStation();
    const id = idOf(await start());
    const live = await liveFrom(suppliers.configs)();
    suppliers.configs.live = async () => {
      if (!checkOf(id).wasStopped) {
        await stop(id);
      }

      return live;
    };

    await ensuring();

    expect(checkOf(id).wasStopped).toBe(true);
    expect(baselines()).toHaveLength(0);
  });

  it('starts a baseline for a check that finds only one stopped before it, and waits for it meanwhile', async () => {
    keptAtStation();
    const earlier = idOf(await start());
    await startingBaselines();
    const old = present((await read(earlier)).baselineReplayId);
    await stop(earlier);

    suppliers.configs.validate = plannedOtherwise();
    const id = idOf(
      await start({ ...PLAN, prompt: 'Build it well.' }, true, undefined, {
        now: () => new Date(NOW.getTime() + 60_000),
        sleep: async () => {},
      }),
    );
    await finished(ownReplayOf(id));

    expect(await read(id)).toMatchObject({
      result: 'running',
      baselineReplayId: null,
    });

    await ensuring();
    const own = (await read(id)).baselineReplayId;

    expect(own).not.toBeNull();
    expect(own).not.toBe(old);
    expect(memory.replays.get(old)?.wasStopped).toBe(true);
  });

  it('starts no other baseline for a check whose own was stopped', async () => {
    keptAtStation();
    const id = idOf(await start());
    await startingBaselines();
    const own = present((await read(id)).baselineReplayId);
    const running = present(memory.replays.get(own));
    memory.replays.set(own, running.stop(NOW, BY, 'requested'));
    await finished(ownReplayOf(id));
    const before = memory.replays.size;

    await ensuring();

    expect(memory.replays.size).toBe(before);
    expect(await read(id)).toMatchObject({
      result: 'undecided',
      undecidedBecause: 'baseline-unfinished',
      baselineReplayId: own,
    });
  });

  describe('when the request for the baseline is heard late', () => {
    const foundIts = async () => {
      keptAtStation();
      const id = idOf(await start());

      await ensuring();
      await ensuring();
      expect(checkOf(id).baseline).toBe('found');

      return { id, baseline: present(baselines()[0]) };
    };

    it('starts none while the one that the check found runs, and none once it decided', async () => {
      const { id, baseline } = await foundIts();

      await startingBaselines();
      await finished(ownReplayOf(id));
      await finished(baseline.id);
      await startingBaselines();

      expect(baselines()).toHaveLength(1);
      expect((await read(id)).result).toBe('passed');
    });

    it('starts none once the one that the check found is gone', async () => {
      const { id, baseline } = await foundIts();
      memory.replays.delete(baseline.id.value);
      await finished(ownReplayOf(id));

      await startingBaselines();

      expect(baselines()).toHaveLength(0);
      expect(await read(id)).toMatchObject({
        result: 'undecided',
        undecidedBecause: 'no-baseline',
      });
    });

    it('starts no second one once the one that started for the check was stopped', async () => {
      const { baseline } = await foundIts();
      await memory.replayRepository.save(baseline.stop(NOW, BY, 'requested'));

      await startingBaselines();

      expect(baselines()).toHaveLength(1);
    });

    it('starts none once the check gave up on it, and keeps no config for it', async () => {
      keptAtStation();
      const id = idOf(await start());
      const { configs } = suppliers;
      const live = await liveFrom(configs)();
      configs.live = async () => ({
        ...live,
        hashes: StationHashes.of({
          behaviour: '7'.repeat(64),
          scoring: '8'.repeat(64),
        }),
      });
      await ensuring();

      await startingBaselines();

      expect(checkOf(id).baseline).toBe('unavailable');
      expect(baselines()).toHaveLength(0);
      expect(
        [...memory.candidates.values()].filter((each) => each.kind === 'live'),
      ).toHaveLength(0);
    });

    it('starts one for a check that found only one from before it, which had ended at its ceiling', async () => {
      const { id: first, baseline } = await foundIts();
      const { ceiling } = baseline;
      await memory.replayRepository.save(
        baseline.spentSoFarAt(ceiling, ceiling, NOW),
      );
      await stop(first);
      const id = idOf(
        await start(PLAN, true, undefined, {
          ...CLOCK,
          now: () => new Date(NOW.getTime() + 60_000),
        }),
      );
      expect(id).not.toBe(first);
      await ensuring();
      expect(checkOf(id).baseline).toBe('found');

      await startingBaselines();

      expect(baselines()).toHaveLength(2);
      expect((await read(id)).result).toBe('running');
    });

    it('starts none once its own is gone, though one is there that was stopped before the check', async () => {
      const { id: first, baseline } = await foundIts();
      await memory.replayRepository.save(baseline.stop(NOW, BY, 'requested'));
      await stop(first);
      const id = idOf(
        await start(PLAN, true, undefined, {
          ...CLOCK,
          now: () => new Date(NOW.getTime() + 60_000),
        }),
      );
      await ensuring();
      await ensuring();
      expect(checkOf(id).baseline).toBe('found');
      memory.replays.delete(present((await read(id)).baselineReplayId));

      await startingBaselines();

      expect(baselines().map((each) => each.id)).toEqual([baseline.id]);
    });
  });

  it('starts none for a check whose baseline another server found while this one read the live config', async () => {
    keptAtStation();
    const id = idOf(await start());
    const live = await liveFrom(suppliers.configs)();
    let isRead = false;
    suppliers.configs.live = async () => {
      if (!isRead) {
        isRead = true;
        await ensuring();
        await ensuring();
        memory.replays.delete(baselines()[0]?.id.value ?? '');
      }

      return live;
    };

    await ensuring();

    expect(checkOf(id).baseline).toBe('found');
    expect(baselines()).toHaveLength(0);
  });

  it('is undecided once the baseline it found is gone', async () => {
    keptAtStation();
    const id = idOf(await start());

    await ensuring();
    await ensuring();
    memory.replays.delete(baselines()[0]?.id.value ?? '');
    await finished(ownReplayOf(id));

    expect(await read(id)).toMatchObject({
      result: 'undecided',
      undecidedBecause: 'no-baseline',
    });
  });
});

describe('ReadReplayCheckHandler', () => {
  it('reads a running check to any reader of the team, with each task of the set and why it stands where it does', async () => {
    keptAtStation();
    const id = idOf(await start());
    const check = checkOf(id);

    expect(await read(id)).toMatchObject({
      result: 'running',
      undecidedBecause: null,
      attempt: 1,
      baselineReplayId: null,
      threshold: {
        maxRegressions: 1,
        ceiling: { amount: 30, currency: 'USD' },
      },
      reference: { commit: null, pullRequest: 42 },
      scoringPinnedToLive: ['check', 'runners'],
      taskCount: 3,
    });
    expect(check.replayId?.value).toBeTruthy();
    expect((await read(id)).tasks).toEqual([
      expect.objectContaining({
        regressed: false,
        live: { result: 'absent', successRate: null, reason: 'Not replayed.' },
        candidate: {
          result: 'pending',
          successRate: null,
          reason: 'The replay has not finished.',
        },
      }),
      expect.anything(),
      expect.anything(),
    ]);
    expect(await read(id)).not.toHaveProperty('replayUrl');
  });

  it('finds no check for one off the team', async () => {
    keptAtStation();
    const id = idOf(await start());

    expect(await errorOf(read(id, null))).toBe('not-found');
  });
});

describe('StopSupersededChecks', () => {
  const LATER: ClockPort = {
    now: () => new Date(NOW.getTime() + 60_000),
    sleep: async () => {},
  };

  const plannedAs = (
    hashes: StationHashes,
    liveHashes: StationHashes = LIVE_HASHES,
  ) => {
    suppliers.configs.validate = async (_line, _station, block) => ({
      ok: true,
      fingerprint: PLANNED,
      hashes,
      liveHashes,
      scoring: CHECKED,
      changedFrom: StationChanges.none(LIVE_FINGERPRINT),
      ...dependingOn(block),
      block: StationBlock.of(block),
    });
  };

  const stoppingSuperseded = async () => {
    const stopping = superseding();

    for (const event of memory.events.slice()) {
      if (event instanceof ReplayCheckStarted) {
        await stopping.started(event);
      }
    }
  };

  const replayOf = (id: string) =>
    present(memory.replays.get(ownReplayOf(id).value));

  it('stops the replay of an earlier check of the same pull request once a later change of it starts a check', async () => {
    keptAtStation();
    const earlier = idOf(await start());

    plannedAs(
      StationHashes.of({ behaviour: '5'.repeat(64), scoring: '4'.repeat(64) }),
    );
    const later = idOf(
      await start(
        { ...PLAN, prompt: 'Build it well.' },
        true,
        undefined,
        LATER,
      ),
    );

    await stoppingSuperseded();

    expect(replayOf(earlier).current).toBe('stopped');
    expect(replayOf(later).current).not.toBe('stopped');
    expect(await read(earlier)).toMatchObject({
      result: 'undecided',
      undecidedBecause: 'stopped',
      candidate: { stoppedBecause: 'superseded' },
    });
    expect((await read(later)).candidate.stoppedBecause).toBeNull();
  });

  const changedOnce = StationHashes.of({
    behaviour: '5'.repeat(64),
    scoring: '4'.repeat(64),
  });
  const again = { ...PLAN, prompt: 'Build it well.' };

  it('lets the baseline of a superseded check go on once it started, for a later check to measure against', async () => {
    keptAtStation();
    const earlier = idOf(await start());
    await startingBaselines();
    const baseline = present((await read(earlier)).baselineReplayId);

    // Of a live config scored differently, so it measures against a baseline of its own and nobody measures against this one now.
    plannedAs(
      changedOnce,
      StationHashes.of({ behaviour: '9'.repeat(64), scoring: '4'.repeat(64) }),
    );
    await start(again, true, undefined, LATER);
    await stoppingSuperseded();

    expect(replayOf(earlier).stoppedBecause).toBe('superseded');
    expect(memory.replays.get(baseline)?.wasStopped).toBe(false);
  });

  it('starts no baseline for a check superseded before it exists, but the one the later check asks for', async () => {
    keptAtStation();
    const earlier = idOf(await start());
    const unwanted = present(wantedBaselines()[0]);

    plannedAs(changedOnce);
    const later = idOf(await start(again, true, undefined, LATER));
    const wanted = present(wantedBaselines()[1]);

    await stoppingSuperseded();
    await startingBaselines();

    expect(replayOf(earlier).stoppedBecause).toBe('superseded');
    expect(memory.replays.has(unwanted.baselineId.value)).toBe(false);
    expect(memory.candidates.has(unwanted.candidateId.value)).toBe(false);
    expect((await read(later)).baselineReplayId).toBe(wanted.baselineId.value);
  });

  it('locks a superseded check before its replay, as the start of its baseline does, so that baseline cannot start in between', async () => {
    keptAtStation();
    const earlier = idOf(await start());
    plannedAs(changedOnce);
    await start(again, true, undefined, LATER);

    const locked: string[] = [];
    const { locked: check } = checks;
    vi.spyOn(checks, 'locked').mockImplementation((id) => {
      locked.push(id.value);
      return check(id);
    });
    const replays = memory.whileRunsStart();
    const { lockedMany } = replays;
    vi.spyOn(replays, 'lockedMany').mockImplementation((ids) => {
      locked.push(...ids.map((each) => each.value));
      return lockedMany(ids);
    });
    vi.spyOn(memory, 'whileRunsStart').mockReturnValue(replays);

    await stoppingSuperseded();

    expect(locked).toEqual([earlier, ownReplayOf(earlier).value]);
  });

  it('leaves a baseline alone that a check without a replay of its own is only about to use, whether that check supersedes or is stopped', async () => {
    keptAtStation();
    const earlier = idOf(await start());
    await startingBaselines();
    const baseline = present((await read(earlier)).baselineReplayId);

    plannedAs(changedOnce);
    const later = idOf(await start(again, true, undefined, LATER));

    memory.replays.delete(ownReplayOf(later).value);
    await stoppingSuperseded();

    expect(replayOf(earlier).stoppedBecause).toBe('superseded');
    expect(memory.replays.get(baseline)?.wasStopped).toBe(false);

    await stop(later);
    expect(memory.replays.get(baseline)?.wasStopped).toBe(false);
  });

  it('ends a check superseded before its replay exists, and starts neither a replay nor a baseline for it, also once the judge is set', async () => {
    keptAtStation();
    const earlier = idOf(await start());

    memory.replays.clear();
    plannedAs(changedOnce);
    const later = idOf(await start(again, true, undefined, LATER));
    memory.replays.delete(ownReplayOf(earlier).value);

    await stoppingSuperseded();
    for (const event of memory.events.slice()) {
      if (event instanceof ReplayCheckStarted) {
        await startingReplays().started(event);
      }
    }
    await startingReplays().judgeChanged(checkOf(earlier).teamId);

    expect(memory.replays.has(ownReplayOf(earlier).value)).toBe(false);
    expect(memory.replays.has(ownReplayOf(later).value)).toBe(true);
    expect(checkOf(earlier).wasStopped).toBe(false);
    expect(await read(earlier)).toMatchObject({
      result: 'undecided',
      undecidedBecause: 'stopped',
      stoppedAt: null,
      candidate: { state: null, stoppedBecause: 'superseded' },
    });
    expect((await read(later)).result).toBe('running');
  });

  it('keeps an earlier check of the same pull request whose change is the same', async () => {
    keptAtStation();
    const only = idOf(await start());

    await stoppingSuperseded();

    expect(replayOf(only).current).not.toBe('stopped');
  });

  describe('once a commit comes back', () => {
    let minutes = 0;

    beforeEach(() => {
      minutes = 0;
      answers = new Map();
      keptAtStation();
    });

    const job = (
      change: 'A' | 'B',
      key: string,
      pullRequest = 42,
      commit = COMMITS[change],
    ) => {
      minutes += 1;
      const at = new Date(NOW.getTime() + minutes * 60_000);

      plannedAs(change === 'A' ? PLANNED_HASHES : changedOnce);

      return start(
        { ...PLAN, prompt: `Build it as ${change}.` },
        true,
        undefined,
        { now: () => at, sleep: async () => {} },
        {},
        key,
        commit,
        pullRequest,
      );
    };

    const push = (change: 'A' | 'B', key = `push-${minutes + 1}`) => {
      head = { commit: COMMITS[change], merged: null };

      return job(change, key);
    };

    const passed = async (id: string) => {
      await startingBaselines();
      await finished(ownReplayOf(id));
      await finished(ReplayId.of(present((await read(id)).baselineReplayId)));
      expect((await read(id)).result).toBe('passed');
    };

    it.each([
      ['another key', 'push-3'],
      ['the key it had', 'push-1'],
    ])(
      'stops no other check when one that passed answers again, asked with %s',
      async (_, key) => {
        const first = idOf(await push('A'));
        await passed(first);
        const between = idOf(await push('B'));

        expect(await push('A', key)).toMatchObject({ id: first });
        await stoppingSuperseded();
        expect((await read(between)).result).toBe('running');
        expect((await read(first)).result).toBe('passed');
        expect(checks.stored.size).toBe(2);
      },
    );

    it('starts a check of its own while the first runs, once a later push has one that will stop the first', async () => {
      const first = idOf(await push('A'));
      const between = idOf(await push('B'));
      const last = idOf(await push('A'));

      await stoppingSuperseded();

      expect(last).not.toBe(first);
      expect(replayOf(first).stoppedBecause).toBe('superseded');
      expect(replayOf(between).stoppedBecause).toBe('superseded');
      expect((await read(last)).result).toBe('running');
    });

    it('is checked anew under the key of a check that was replaced, and answers that one from then on', async () => {
      const first = idOf(await push('A'));
      const between = idOf(await push('B'));
      await stoppingSuperseded();

      const again = idOf(await push('A', 'push-1'));
      await stoppingSuperseded();

      expect(again).not.toBe(first);
      expect(replayOf(between).stoppedBecause).toBe('superseded');
      expect((await read(again)).result).toBe('running');
      expect(await push('A', 'push-1')).toEqual({
        outcome: 'created',
        id: again,
        replayed: true,
      });
      expect(checks.stored.size).toBe(3);
    });

    it('shares the check that the same change got while it waited, also when the line raised its ceiling meanwhile', async () => {
      const { locked } = memory.setRepository;
      let first = '';
      const waiting = vi
        .spyOn(memory.setRepository, 'locked')
        .mockImplementation(async (id) => {
          waiting.mockRestore();
          first = idOf(await push('A', 'push-1'));
          suppliers.lines.threshold = ReplayThreshold.of({
            maxRegressions: 1,
            ceiling: 60,
            currency: 'USD',
            minGain: 0.05,
          });

          return locked(id);
        });

      expect(await push('A', 'push-2')).toMatchObject({ id: first });
      expect(checks.stored.size).toBe(1);
    });

    it('asks to try again once other pushes kept coming in between, and names no check, as it has none', async () => {
      const { locked } = memory.setRepository;
      let isBetween = false;
      vi.spyOn(memory.setRepository, 'locked').mockImplementation(
        async (id) => {
          if (!isBetween) {
            isBetween = true;
            await push('B');
            head = { commit: COMMITS.A, merged: null };
            plannedAs(PLANNED_HASHES);
            isBetween = false;
          }

          return locked(id);
        },
      );

      await expect(push('A')).rejects.toThrow(
        'Another push of the pull request asked for a replay check at the same time. Please try again.',
      );
      expect(checks.stored.size).toBe(1);
    });

    it('answers with a check of another pull request that passes while the newest push waits to start its own, and stops no other', async () => {
      const elsewhere = idOf(await job('A', 'elsewhere', 7));
      await startingBaselines();
      const between = idOf(await push('B'));
      const { locked } = memory.setRepository;
      const waiting = vi
        .spyOn(memory.setRepository, 'locked')
        .mockImplementation(async (id) => {
          waiting.mockRestore();
          const { baselineReplayId } = await read(elsewhere);

          await finished(ownReplayOf(elsewhere));
          await finished(ReplayId.of(present(baselineReplayId)));

          return locked(id);
        });

      expect(await push('A')).toMatchObject({ id: elsewhere });
      expect((await read(elsewhere)).result).toBe('passed');
      expect((await read(between)).result).toBe('running');
      expect(checks.stored.size).toBe(2);
    });

    const overtaken = (change: 'A' | 'B') => ({
      outcome: 'not-newest-push',
      commit: COMMITS[change],
      pullRequest: 42,
    });

    describe('or an older push asks', () => {
      it.each([
        ['is known', () => {}],
        [
          'cannot be read',
          () => {
            head = null;
          },
        ],
      ])(
        'answers a check that passed, and leaves the check of the newest push alone, when the head %s',
        async (_, headIs) => {
          const first = idOf(await push('A'));
          await passed(first);
          const newest = idOf(await push('B'));
          headIs();

          for (const key of ['push-1', 'job-again']) {
            expect(await job('A', key)).toMatchObject({ id: first });
          }
          expect(replayOf(newest).current).not.toBe('stopped');
          expect(checks.stored.size).toBe(2);
        },
      );

      it('starts no check and stops none when its commit has none, and says that a newer push is there', async () => {
        const newest = idOf(await push('B'));
        const kept = memory.candidates.size;

        expect(await job('A', 'job-again')).toEqual(overtaken('A'));
        expect(replayOf(newest).current).not.toBe('stopped');
        expect(checks.stored.size).toBe(1);
        expect(memory.candidates.size).toBe(kept);
      });

      it('starts no check for the first of two quick pushes, when the second is there before it asks', async () => {
        head = { commit: COMMITS.B, merged: null };

        expect(await job('A', 'push-1')).toEqual(overtaken('A'));
        expect(checks.stored.size).toBe(0);
      });

      it.each(['push-1', 'job-again'])(
        'starts no check in place of the one that the newest push replaced, or is about to, asked with %s',
        async (key) => {
          await push('A');
          const newest = idOf(await push('B'));

          expect(await job('A', key)).toEqual(overtaken('A'));
          await stoppingSuperseded();
          expect(await job('A', key)).toEqual(overtaken('A'));
          expect(replayOf(newest).current).not.toBe('stopped');
          expect(checks.stored.size).toBe(2);
        },
      );

      it('is checked under the same key once GitHub shows that it was the newest push after all', async () => {
        await push('A');
        await push('B');
        await stoppingSuperseded();

        expect(await job('A', 'push-3')).toEqual(overtaken('A'));
        const second = idOf(await push('A', 'push-3'));

        expect((await read(second)).result).toBe('running');
        expect(checks.stored.size).toBe(3);
      });

      it('stops nothing for a push that came after it read the head', async () => {
        const first = idOf(await push('A'));
        await passed(first);
        head = { commit: COMMITS.A, merged: null };
        const pushed: ReplayCheckStartedOutcome[] = [];
        headIsRead = async () => {
          headIsRead = async () => {};
          pushed.push(await push('B', 'push-2'));
        };

        expect(await job('A', 'push-1')).toMatchObject({ id: first });
        expect(replayOf(idOf(present(pushed[0]))).current).not.toBe('stopped');
      });
    });

    describe('or two plans of one commit are checked at the same station', () => {
      const plan = (change: 'A' | 'B') => {
        head = { commit: COMMITS.A, merged: null };

        return job(change, `plan-${change}`, 42, COMMITS.A);
      };

      it('answers each its own check when their jobs run again, and starts nothing', async () => {
        const one = idOf(await plan('A'));
        await stoppingSuperseded();
        const other = idOf(await plan('B'));
        await stoppingSuperseded();
        expect((await read(one)).result).toBe('undecided');

        for (let again = 1; again <= 3; again += 1) {
          expect(await plan('A')).toMatchObject({ id: one });
          expect(await plan('B')).toMatchObject({ id: other });
          await stoppingSuperseded();
        }

        expect((await read(other)).result).toBe('running');
        expect(checks.stored.size).toBe(2);
      });

      it.each([
        ['is about to stop', false],
        ['stopped', true],
      ])(
        'checks a later push anew that shared a check which another plan of the old commit %s',
        async (_, isHeard) => {
          const one = idOf(await plan('A'));
          const later = () => {
            head = { commit: COMMITS.B, merged: null };

            return job('A', 'later', 42, COMMITS.B);
          };

          if (isHeard) {
            await later();
          }
          await plan('B');
          if (isHeard) {
            await stoppingSuperseded();
          }

          const newest = idOf(await later());
          await stoppingSuperseded();

          expect(newest).not.toBe(one);
          expect((await read(newest)).result).toBe('running');
          expect(checks.stored.size).toBe(3);
        },
      );

      it.each([
        ['the one that passed', ['A', 'B'] as const],
        ['the one that runs', ['B', 'A'] as const],
      ])(
        'checks neither again for pushes that change neither, when %s is asked for first',
        async (_, order) => {
          const one = idOf(await plan('A'));
          await passed(one);
          const other = idOf(await plan('B'));
          await stoppingSuperseded();
          const answers = { A: one, B: other };

          for (const digit of ['1', '2', '3']) {
            const commit = digit.repeat(40);

            for (const change of order) {
              head = { commit, merged: null };
              expect(
                await job(change, `${digit}-${change}`, 42, commit),
              ).toMatchObject({ id: answers[change] });
              await stoppingSuperseded();
            }
          }

          expect((await read(other)).result).toBe('running');
          expect(checks.stored.size).toBe(2);
        },
      );

      it('leaves the check of the other plan alone when one that passed answers again', async () => {
        const one = idOf(await plan('A'));
        await passed(one);
        const other = idOf(await plan('B'));
        await stoppingSuperseded();

        expect(await plan('A')).toMatchObject({ id: one });
        expect((await read(other)).result).toBe('running');
      });
    });

    it('checks a commit of the base branch, which some CI jobs name, as before', async () => {
      const newest = idOf(await push('A'));
      const other = idOf(await job('B', 'comment-1', 42, COMMITS.base));
      await stoppingSuperseded();

      expect((await read(other)).result).toBe('running');
      expect(replayOf(newest).stoppedBecause).toBe('superseded');
      expect(await job('B', 'comment-2', 42, COMMITS.base)).toMatchObject({
        id: other,
      });
      expect(checks.stored.size).toBe(2);
    });

    describe('or GitHub does not say which push is the newest', () => {
      it('answers the check that a later push replaced to its key, and starts nothing', async () => {
        const first = idOf(await push('A'));
        const newest = idOf(await push('B'));
        head = null;

        expect(await job('A', 'push-1')).toMatchObject({ id: first });
        await stoppingSuperseded();
        expect(await job('A', 'push-1')).toMatchObject({ id: first });
        expect((await read(first)).result).toBe('undecided');
        expect(replayOf(newest).current).not.toBe('stopped');
        expect(checks.stored.size).toBe(2);
      });

      it('answers the check that took the place of a replaced one under its key', async () => {
        await push('A');
        await push('B');
        await stoppingSuperseded();
        const again = idOf(await push('A', 'push-1'));
        await stoppingSuperseded();
        head = null;

        expect(await job('A', 'push-1')).toMatchObject({ id: again });
        expect(checks.stored.size).toBe(3);
      });

      it('shares a check that runs, also when a later push is about to stop it', async () => {
        const first = idOf(await push('A'));
        await push('B');
        head = null;

        expect(await job('A', 'job-again')).toMatchObject({ id: first });
        expect(checks.stored.size).toBe(2);
      });

      it('starts one check for a replaced change however many keys ask, and stops those before it', async () => {
        await push('A');
        const between = idOf(await push('B'));
        await stoppingSuperseded();
        head = null;

        const again = idOf(await job('A', 'job-1'));
        await stoppingSuperseded();
        for (const key of ['job-2', 'job-3', 'job-4']) {
          expect(await job('A', key)).toMatchObject({ id: again });
        }

        expect(checkOf(again).ref.pullRequest).toBe(42);
        expect(replayOf(between).stoppedBecause).toBe('superseded');
        expect(checks.stored.size).toBe(3);
      });
    });

    it('leaves a check alone that answered a push which came after another read the head', async () => {
      const running = idOf(await push('A'));
      headIsRead = async () => {
        headIsRead = async () => {};
        expect(await push('A', 'push-3')).toMatchObject({ id: running });
        plannedAs(changedOnce);
      };

      expect(await push('B', 'push-2')).toEqual(overtaken('B'));
      await stoppingSuperseded();

      expect((await read(running)).result).toBe('running');
    });

    it('is checked anew once its check was replaced before its replay existed', async () => {
      const first = idOf(await push('A'));
      memory.replays.delete(ownReplayOf(first).value);
      const between = idOf(await push('B'));
      memory.replays.delete(ownReplayOf(first).value);
      await stoppingSuperseded();
      expect(checkOf(first).supersededAt).not.toBeNull();
      await stop(between);

      expect(idOf(await push('A', 'push-1'))).not.toBe(first);
    });

    it('answers a check that a person stopped to its key, and starts nothing', async () => {
      const only = idOf(await push('A'));
      await stop(only);

      expect(await push('A', 'push-1')).toMatchObject({ id: only });
      expect(checks.stored.size).toBe(1);
    });
  });

  it('ends a check replaced after its replay ended and before its baseline started, and starts no baseline for it', async () => {
    keptAtStation();
    const earlier = idOf(await start());
    const unwanted = present(wantedBaselines()[0]);
    await finished(ownReplayOf(earlier));

    plannedAs(changedOnce);
    const later = idOf(await start(again, true, undefined, LATER));
    await stoppingSuperseded();
    await startingBaselines();

    expect(memory.replays.has(unwanted.baselineId.value)).toBe(false);
    expect((await read(later)).baselineReplayId).not.toBeNull();
    expect(await read(earlier)).toMatchObject({
      result: 'undecided',
      undecidedBecause: 'stopped',
      stoppedAt: null,
      baselineReplayId: null,
      candidate: { state: 'finished', stoppedBecause: 'superseded' },
    });
  });
});

describe('StartReplayCheckHandler, after a search', () => {
  const searched = (
    set: ReplaySet,
    subsets: readonly (readonly RunId[])[],
  ): void => {
    memory.candidates.set('candidate_live', candidateOf('live'));
    memory.candidates.set('candidate_searched', candidateOf('searched'));
    memory.replays.set(
      'replay_seed',
      replayedAs(
        replayFor(set, 'replay_seed', 'candidate_live', null, true, 3),
        () => 'completed',
      ),
    );
    subsets.forEach((runs, index) =>
      memory.replays.set(
        `replay_searched_${index}`,
        replayedAs(
          replayFor(
            set,
            `replay_searched_${index}`,
            'candidate_searched',
            runs,
            false,
            1,
            SEARCH_ID,
            'replay_seed',
          ),
          () => 'completed',
        ),
      ),
    );
  };

  const plannedAsSearched = (): void => {
    const planned = suppliers.configs.validate;

    suppliers.configs.validate = async (...input) => {
      const found = await planned(...input);

      return found?.ok ? { ...found, hashes: HASHES } : found;
    };
  };

  beforeEach(plannedAsSearched);

  it('takes a search’s replays of the same config as its result, against the search’s seed, and replays nothing once they cover every run', async () => {
    const set = keptAtStation();
    const [first, second, third] = set.runs;
    searched(set, [[first, second], [third]]);
    const before = memory.replays.size;

    const id = idOf(await start());
    const check = checkOf(id);
    const shown = await read(id);

    expect(check.replayId).toBeNull();
    expect(check.reused?.seed.value).toBe('replay_seed');
    expect(check.reused?.runs.map((each) => each.value).sort()).toEqual(
      set.runs.map((each) => each.value).sort(),
    );
    expect(memory.replays.size).toBe(before);
    expect(wantedBaselines()).toHaveLength(0);
    expect(shown.result).toBe('passed');
    expect(shown.baselineReplayId).toBe('replay_seed');
    expect([...shown.reusedReplayIds].sort()).toEqual([
      'replay_searched_0',
      'replay_searched_1',
    ]);
    expect(shown.tasks).toHaveLength(3);
    expect(shown.candidate.spent?.amount).toBe(0);
  });

  it('replays only the runs no search replayed, against the search’s seed', async () => {
    const set = keptAtStation();
    const [first, second, third] = set.runs;
    searched(set, [[first, second]]);

    const id = idOf(await start());
    const own = present(memory.replays.get(ownReplayOf(id).value));

    expect(own.runSubset?.map((each) => each.value)).toEqual([third.value]);
    expect(own.pairwiseReferenceId?.value).toBe('replay_seed');
    expect(wantedBaselines()).toHaveLength(0);
    expect((await read(id)).result).toBe('running');

    await finished(own.id);

    const shown = await read(id);

    expect(shown.result).toBe('passed');
    expect(shown.taskCount).toBe(3);
  });

  it('answers with the search’s replays rather than an earlier check of the change that replayed it afresh', async () => {
    const set = keptAtStation();
    suppliers.lines.threshold = threshold(0);
    const fresh = idOf(await start());

    await startingBaselines();
    for (const each of [...memory.replays.values()].filter(
      (replay) => replay.baseline,
    )) {
      await finished(each.id);
    }
    await finished(ownReplayOf(fresh), false);
    expect((await read(fresh)).result).toBe('failed');

    searched(set, [set.runs]);
    const again = idOf(await start());

    expect(again).not.toBe(fresh);
    expect(checkOf(again).attempt).toBe(2);
    expect((await read(again)).result).toBe('passed');
  });
});

describe('StopFailedChecks', () => {
  it('checks a maintenance task’s pull request on its pattern’s tasks and per-run signal, and fails a change that does not cut it (R7-5)', async () => {
    const set = keptAtStation();
    const [, first, second] = set.entries;
    aimed = {
      code: '{"mode":"failing-tool-call","failure":"f"}',
      shows: 'The run calls cat on a path that is not there',
      gate: 'yes',
      tasks: [first.taskId.value, second.taskId.value],
      runs: [],
    };
    const id = idOf(await start());

    expect(checkOf(id).aim?.tasks.map((each) => each.value)).toEqual([
      first.taskId.value,
      second.taskId.value,
    ]);

    // The pattern's tasks run first, on both sides.
    expect(
      present(memory.replays.get(ownReplayOf(id).value))
        .entries.slice(0, 2)
        .map((each) => each.taskId.value),
    ).toEqual([first.taskId.value, second.taskId.value]);
    expect(wantedBaselines()[0]?.firstTasks).toEqual([
      first.taskId,
      second.taskId,
    ]);

    await startingBaselines();
    const baseline = present(
      [...memory.replays.values()].find((each) => each.baseline),
    );
    expect(baseline.entries[0]?.taskId).toEqual(first.taskId);
    let n = 0;
    const liveIds = () => RunId.of(`live_run_${n++}`);
    memory.replays.set(
      baseline.id.value,
      replayedAs(baseline, () => 'completed', 1, 'USD', undefined, liveIds),
    );
    // The live config shows the pattern on every run; the change on every run too.
    showing = new Set([
      ...Array.from({ length: 9 }, (_, at) => `live_run_${at}`),
      ...Array.from({ length: 3 }, (_, at) => `replay_run_${at}`),
    ]);
    await finished(ownReplayOf(id));

    expect(await read(id)).toMatchObject({
      result: 'failed',
      failedBecause: 'pattern-not-dropped',
      pattern: {
        tasks: 2,
        live: { shown: 6, scored: 6 },
        change: { shown: 2, scored: 2 },
        verdict: 'not-dropped',
      },
    });

    // The change shows it on none of its runs: it passes.
    showing = new Set(Array.from({ length: 9 }, (_, at) => `live_run_${at}`));

    expect(await read(id)).toMatchObject({
      result: 'passed',
      pattern: { change: { shown: 0, scored: 2 }, verdict: 'dropped' },
    });

    // The live config shows it on none of its runs: replay cannot prove the fix, so the check decides nothing.
    showing = new Set();

    expect(await read(id)).toMatchObject({
      result: 'undecided',
      undecidedBecause: 'pattern-not-reproduced',
      pattern: { verdict: 'not-reproduced' },
    });
  });

  it('scores no run of a check’s pattern to stop it, while it holds the check and its replays', async () => {
    const set = keptAtStation();
    aimed = {
      code: '{"mode":"failing-tool-call","failure":"f"}',
      shows: 'The run calls cat on a path that is not there',
      gate: 'yes',
      tasks: [present(set.entries[1]).taskId.value],
      runs: [],
    };
    const id = idOf(await start());

    await startingBaselines();
    await finished(ownReplayOf(id));
    expect((await read(id)).result).toBe('running');
    expect(scoredRuns).not.toHaveLength(0);
    scoredRuns = [];

    await stop(id);

    expect(scoredRuns).toHaveLength(0);
    expect(checkOf(id).wasStopped).toBe(true);
  });

  it('holds the change’s runs to the live config’s runs of the same task, and the live config’s to none (R11-P2-71)', async () => {
    const set = keptAtStation();
    const [, first, second] = set.entries;
    aimed = {
      code: '{"mode":"cost-outlier","amount":5,"currency":"USD","times":4}',
      shows: 'The run costs twice what the station spent per run',
      gate: 'yes',
      tasks: [first.taskId.value, second.taskId.value],
      runs: [],
    };
    const id = idOf(await start());

    await startingBaselines();
    const baseline = present(
      [...memory.replays.values()].find((each) => each.baseline),
    );
    let n = 0;
    memory.replays.set(
      baseline.id.value,
      replayedAs(
        baseline,
        () => 'completed',
        1,
        'USD',
        undefined,
        () => RunId.of(`live_run_${n++}`),
      ),
    );
    await finished(ownReplayOf(id));
    scoredRuns = [];
    await read(id);

    expect(scoredRuns).toHaveLength(2);
    const [change, live] = scoredRuns;
    const liveOf = (task: string) =>
      live.filter((each) => each.taskId === task).map((each) => each.runId);

    expect(change).toHaveLength(2);
    for (const each of change) {
      expect(each.against).toEqual(liveOf(each.taskId));
      expect(each.against?.length).toBeGreaterThan(0);
    }
    expect(live.every((each) => each.against === undefined)).toBe(true);
  });

  const failing = async (id: string, set: ReplaySet) => {
    await startingBaselines();
    const baseline = present(
      [...memory.replays.values()].find((each) => each.baseline),
    );
    await finished(baseline.id);

    const own = present(memory.replays.get(ownReplayOf(id).value)).reserving(
      slots(set.runs.length),
      runIds(),
      new Date(),
    );
    const [entry] = own.entries;
    const run = present(entry.run);
    memory.replays.set(own.id.value, ranToEnd(own, run, 'failed', 1));

    await new StopFailedChecks(
      checks,
      memory.whileRunsStart(),
      evaluations(),
      CLOCK,
      TRANSACTION,
    ).concluded(new ReplayEntryConcluded(own.id, set.workspaceId, set.id, run));
  };

  it('stops the rest of a check’s replay once more tasks regressed than its threshold allows', async () => {
    suppliers.lines.threshold = threshold(0);
    const set = keptAtStation();
    const id = idOf(await start());

    await failing(id, set);

    const stopped = present(memory.replays.get(ownReplayOf(id).value));

    expect(stopped.wasStopped).toBe(true);
    expect(stopped.stoppedBecause).toBe('check-failed');
    expect((await read(id)).result).toBe('failed');
  });

  // As while a deploy goes on: a server that does not know yet that a later check replaced it starts its replay all the same.
  const startedThoughSuperseded = async () => {
    const set = keptAtStation();
    const id = idOf(await start());

    await startingBaselines();
    checks.stored.set(id, checkOf(id).superseded(NOW));

    return { id, set };
  };

  it('stops the replay of a superseded check on a failure too, should it run all the same', async () => {
    suppliers.lines.threshold = threshold(0);
    const { id, set } = await startedThoughSuperseded();

    await failing(id, set);

    expect(memory.replays.get(ownReplayOf(id).value)?.stoppedBecause).toBe(
      'check-failed',
    );
    expect((await read(id)).result).toBe('failed');
  });

  it('reads a superseded check whose replay runs all the same as running, and lets a person stop it', async () => {
    const { id } = await startedThoughSuperseded();

    expect(await read(id)).toMatchObject({
      result: 'running',
      candidate: { stoppedBecause: null },
    });

    await stop(id);

    expect(memory.replays.get(ownReplayOf(id).value)?.stoppedBecause).toBe(
      'requested',
    );
  });
});
