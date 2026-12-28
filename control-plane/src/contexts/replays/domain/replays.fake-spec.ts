import { createHash } from 'node:crypto';

import { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import { ReplayCheck } from '@replays/domain/aggregates/replay-check.aggregate';
import {
  type ReplayedStation,
  ReplaySet,
} from '@replays/domain/aggregates/replay-set.aggregate';
import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { Search } from '@replays/domain/aggregates/search.aggregate';
import { referenced } from '@replays/domain/value-objects/accepted-reference.fake-spec';
import type { Block } from '@replays/domain/value-objects/block-shape';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { CandidateScoring } from '@replays/domain/value-objects/candidate-scoring.vo';
import { ChangeChecks } from '@replays/domain/value-objects/change-checks.vo';
import type { Unjudged } from '@replays/domain/value-objects/entry-judging.vo';
import { EntryMeasures } from '@replays/domain/value-objects/entry-measures.vo';
import {
  type PairOutcome,
  PairVerdict,
} from '@replays/domain/value-objects/entry-pairing.vo';
import { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import type { KeptFinding } from '@replays/domain/value-objects/hiding-finding';
import { Hypothesis } from '@replays/domain/value-objects/hypothesis.vo';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import type { ClaimMarks } from '@replays/domain/value-objects/judging-attempt';
import { MeteredUse } from '@replays/domain/value-objects/metered-use.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import type { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { PlannedRef } from '@replays/domain/value-objects/planned-ref.vo';
import { ReplayCheckId } from '@replays/domain/value-objects/replay-check-id.vo';
import type { RunResult } from '@replays/domain/value-objects/replay-ending';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { RubricVersion } from '@replays/domain/value-objects/rubric-version.vo';
import { RunEnd } from '@replays/domain/value-objects/run-end.vo';
import { SearchAgent } from '@replays/domain/value-objects/search-agent.vo';
import { SearchAsk } from '@replays/domain/value-objects/search-ask.vo';
import { SearchBudget } from '@replays/domain/value-objects/search-budget.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { SearchObjective } from '@replays/domain/value-objects/search-objective';
import { SearchRequest } from '@replays/domain/value-objects/search-request.vo';
import { SetEntriesDigest } from '@replays/domain/value-objects/set-entries-digest.vo';
import { SetUsers } from '@replays/domain/value-objects/set-users.vo';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { StationChanges } from '@replays/domain/value-objects/station-changes.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { StationHashes } from '@replays/domain/value-objects/station-hashes.vo';
import { StationPath } from '@replays/domain/value-objects/station-path.vo';
import { A_TEAM_JUDGE } from '@replays/domain/value-objects/team-judge.fake-spec';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { changeActorIn } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { SearchableField } from '@shared-kernel/domain/value-objects/searchable-field';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const ENTRIES = SetEntriesDigest.of('e'.repeat(64));

export const OTHER_ENTRIES = SetEntriesDigest.of('f'.repeat(64));

export const NOW = new Date('2026-10-01T09:00:00.000Z');

export const later = (ms: number): Date => new Date(NOW.getTime() + ms);

export const STATION: ReplayedStation = {
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  lineId: LineId.of('line_1'),
  stationId: StationId.of('station_build'),
};

export const FINGERPRINT = StationFingerprint.of('a'.repeat(64));

export const LIVE_FINGERPRINT = StationFingerprint.of('b'.repeat(64));

export const HASHES = StationHashes.of({
  behaviour: '1'.repeat(64),
  scoring: '2'.repeat(64),
});

export const LIVE_HASHES = StationHashes.of({
  behaviour: 'd'.repeat(64),
  scoring: 'e'.repeat(64),
});

export const AT = present(StationPath.of('core', 'delivery', 'build'));

export const BY = changeActorIn(STATION.workspaceId);

const versionOf = (text: string): string => {
  let hash = 0;

  for (const each of text) {
    hash = (hash * 31 + each.charCodeAt(0)) >>> 0;
  }

  return hash.toString(16).padStart(64, '0');
};

export const UNSCORED = CandidateScoring.of({
  checksChanges: false,
  judge: JudgeCriteria.of({ claims: [] }),
  rubricVersion: null,
});

export const JUDGE = JudgeCriteria.of({
  claims: [
    'It drains the queue without dropping a job.',
    'It keeps the order of the jobs.',
  ],
});

export const candidateOf = (
  kind: 'live' | 'searched',
  id = `candidate_${kind}`,
  judge: JudgeCriteria | null = null,
  check: string | null = null,
  fingerprint = FINGERPRINT,
  hiding: readonly KeptFinding[] = [],
  fields: Block = {},
): Candidate => {
  const made = {
    id: CandidateId.of(id),
    station: STATION,
    address: AT,
    block: StationBlock.of({
      key: 'build',
      name: 'Build',
      kind: 'work',
      ...(judge
        ? {
            judge: {
              claims: [...judge.claims],
              passThreshold: judge.passThreshold,
            },
          }
        : {}),
      ...(nonEmpty(check) ? { diffs: true, check } : {}),
      ...fields,
    }),
    fingerprint,
    hashes: kind === 'live' ? LIVE_HASHES : HASHES,
    scoring: CandidateScoring.of({
      checksChanges: check !== null,
      judge: judge ?? JudgeCriteria.of({ claims: [] }),
      rubricVersion: judge
        ? RubricVersion.of(
            versionOf(
              JSON.stringify({
                claims: judge.claims,
                passThreshold: judge.passThreshold,
              }),
            ),
          )
        : null,
    }),
    at: NOW,
  };

  return kind === 'live'
    ? Candidate.live(made)
    : Candidate.fromSearch({
        ...made,
        name: 'shorter-prompt',
        changedFrom: StationChanges.of(LIVE_FINGERPRINT, [
          {
            part: 'prompt',
            name: null,
            kind: 'changed',
            was: null,
            now: null,
          },
        ]),
        search: {
          searchId: SearchId.of('search_of_candidate'),
          iteration: 1,
          hypothesis: Hypothesis.of(
            'A shorter prompt keeps the agent on task.',
          ),
          hiding,
        },
      });
};

export const aSet = (count = 0, id = 'set_1', station = STATION): ReplaySet => {
  const kept = ReplaySet.create({
    id: ReplaySetId.of(id),
    station,
    at: NOW,
  });

  return count === 0
    ? kept
    : kept.refresh(
        referenced({
          add: Array.from({ length: count }, (_, at) => ({
            runId: RunId.of(`original_${at}`),
            taskId: TaskId.of(`task_${at}`),
            stationId: station.stationId,
            unreplayableReason: null,
            reason: null,
            endedAt: NOW,
          })),
          remove: [],
        }),
        NOW,
        SetUsers.none(),
      );
};

export const aCheck = (setId = ReplaySetId.of('set_1')): ReplayCheck =>
  ReplayCheck.start({
    id: ReplayCheckId.of('check_1'),
    station: STATION,
    stationKey: 'build',
    setId,
    candidateId: CandidateId.of('candidate_planned'),
    replayId: ReplayId.of('replay_1'),
    setRuns: [],
    reused: null,
    setEntries: ENTRIES,
    attempt: 1,
    ref: PlannedRef.of({ pullRequest: 42 }),
    liveFingerprint: LIVE_FINGERPRINT,
    candidateFingerprint: FINGERPRINT,
    liveHashes: LIVE_HASHES,
    candidateHashes: HASHES,
    threshold: ReplayThreshold.of({
      maxRegressions: 0,
      ceiling: 10,
      currency: 'USD',
      minGain: 0.05,
    }),
    repeats: 1,
    scoringPinnedToLive: ['diffs', 'check'],
    createdAt: NOW,
    by: BY,
  });

let next = 0;

export const slots = (count: number): readonly number[] =>
  Array.from({ length: count }, (_, slot) => slot);

export const runIds = (): (() => RunId) => {
  next = 0;
  return () => RunId.of(`replay_run_${next++}`);
};

export const aReplay = (
  input: {
    id?: string;
    count?: number;
    ceiling?: number;
    candidate?: Candidate;
    baseline?: boolean;
    at?: Date;
    runSubset?: readonly RunId[];
    searchId?: SearchId;
    repeats?: number;
    calibration?: boolean;
    pairwiseReferenceId?: string;
    unpricedRate?: number;
    patternClaim?: string;
    claimMarks?: ClaimMarks;
    grows?: string;
    judgingPart?: number;
    plannedRate?: number;
  } = {},
): Replay => {
  const started = Replay.start({
    judge: A_TEAM_JUDGE,
    id: ReplayId.of(input.id ?? 'replay_1'),
    set: aSet(input.count ?? 3).snapshot,
    candidate: (input.candidate ?? candidateOf('searched')).asReplayed,
    baseline: input.baseline ?? false,
    ceiling: Money.ceiling(input.ceiling ?? 10, 'USD'),
    at: input.at ?? NOW,
    by: BY,
    ...(input.runSubset ? { runSubset: input.runSubset } : {}),
    ...(input.searchId ? { searchId: input.searchId } : {}),
    ...(nonEmpty(input.patternClaim)
      ? { patternClaim: input.patternClaim }
      : {}),
    ...(input.claimMarks ? { claimMarks: input.claimMarks } : {}),
    ...(input.repeats === undefined ? {} : { repeats: input.repeats }),
    ...(input.calibration ? { calibration: true } : {}),
    ...(input.unpricedRate === undefined
      ? {}
      : { unpricedRate: Money.of(input.unpricedRate, 'USD') }),
    ...(nonEmpty(input.pairwiseReferenceId)
      ? { pairwiseReferenceId: ReplayId.of(input.pairwiseReferenceId) }
      : {}),
    ...(nonEmpty(input.grows) ? { grows: ReplayId.of(input.grows) } : {}),
    ...(input.judgingPart === undefined
      ? {}
      : { judgingPart: Money.of(input.judgingPart, 'USD') }),
    ...(input.plannedRate === undefined
      ? {}
      : { plannedRate: Money.of(input.plannedRate, 'USD') }),
  });

  started.pullEvents();

  return started;
};

export const endOf = (
  result: RunResult,
  more: Partial<{
    stopped: boolean;
    asked: boolean;
    failure: string | null;
  }> = {},
): RunEnd =>
  RunEnd.of({
    result,
    failure:
      more.failure !== undefined
        ? more.failure
        : result === 'failed'
          ? 'exited'
          : null,
    stopped: more.stopped ?? false,
    asked: more.asked ?? false,
    next: result === 'completed' ? 'ship' : null,
    at: later(60_000),
  });

export const measuresOf = (
  cost: number | null,
  ms = 60_000,
  steps = 10,
  currency = 'USD',
  changedLines = 4,
  metered: MeteredUse = MeteredUse.NONE,
): EntryMeasures => {
  const harnessCost = cost === null ? null : Money.of(cost, currency);
  const meteredUnpriced = metered.calls > 0 && metered.cost === null;

  return EntryMeasures.of({
    ms,
    steps,
    errors: null,
    changedLines,
    harnessCost,
    metered,
    runSpent: ModelSpent.of(
      [harnessCost, metered.cost].filter((each) => each !== null),
      (harnessCost ? 0 : 1) + (meteredUnpriced ? metered.calls : 0),
    ),
    tokens: { input: 100, output: 50, cacheRead: null, cacheWrite: null },
  });
};

// What a run spent, as Runs tells it: in any currencies, with calls that nobody could price, or nothing.
// Its harness may say what its own part cost, and its tool calls may be metered.
export const measuresSpending = (
  runSpent: ModelSpent,
  harnessCost: Money | null = null,
  metered: MeteredUse = MeteredUse.NONE,
): EntryMeasures =>
  EntryMeasures.of({ ...measuresOf(null), harnessCost, metered, runSpent });

export const premeteredMeasuresOf = (cost: number | null): EntryMeasures => {
  const measures = measuresOf(cost);

  return EntryMeasures.of({
    ms: measures.ms,
    steps: measures.steps,
    errors: measures.errors,
    changedLines: measures.changedLines,
    harnessCost: measures.harnessCost,
    metered: measures.metered,
    runSpent: null,
    tokens: measures.tokens,
  });
};

export const ranToEnd = (
  replay: Replay,
  run: RunId,
  result: RunResult,
  cost: number | EntryMeasures | null,
): Replay =>
  replay
    .confirm(run, FINGERPRINT, NOW)
    .recordRunEnd(run, endOf(result))
    .recordReview(run, ChangeChecks.of([]), null, later(60_000))
    .measure(
      run,
      cost instanceof EntryMeasures ? cost : measuresOf(cost),
      later(61_000),
    )
    .recordVerdict(run, REFERENCE_MET, later(62_000));

export const sha256 = (text: string): string =>
  createHash('sha256').update(text, 'utf8').digest('hex');

export const SEARCH_ID = SearchId.of('search_1');

export const AGENT = SearchAgent.of({
  harness: 'claude-code',
  model: 'opus',
  effort: 'high',
});

export const aBudget = (
  input: Partial<{
    iterations: number;
    perIteration: number;
    ceiling: number;
    concurrency: number;
    repeats: number;
  }> = {},
): SearchBudget =>
  SearchBudget.of({
    iterations: input.iterations ?? 3,
    perIteration: input.perIteration ?? 2,
    ceiling: Money.ceiling(input.ceiling ?? 100, 'USD'),
    ...(input.concurrency !== undefined && input.concurrency !== 0
      ? { concurrency: input.concurrency }
      : {}),
    ...(input.repeats !== undefined && input.repeats !== 0
      ? { repeats: input.repeats }
      : {}),
  });

export const aSearch = (
  input: {
    id?: string;
    count?: number;
    budget?: SearchBudget;
    set?: ReplaySet;
    objective?: SearchObjective;
    calibrates?: boolean;
    requestedBy?: string;
    at?: Date;
    aim?: PatternAim;
    asks?: readonly SearchAsk[];
    keep?: readonly SearchableField[];
  } = {},
): Search => {
  const set = input.set ?? aSet(input.count ?? 10);
  const id = nonEmpty(input.id) ? SearchId.of(input.id) : SEARCH_ID;
  const started = Search.start({
    id,
    set: set.snapshot,
    agent: AGENT,
    budget: input.budget ?? aBudget(),
    calibrates: input.calibrates ?? false,
    objective: input.objective ?? (input.aim ? 'pattern' : 'success'),
    ...(input.keep ? { keep: input.keep } : {}),
    ...(input.aim ? { aim: input.aim } : {}),
    split: HeldOutSplit.drawn({
      searchId: id,
      entries: set.entries,
      hash: sha256,
    }),
    seed: {
      candidate: candidateOf('live').asSeed,
      replayId: ReplayId.of('replay_seed'),
    },
    // A search aims at a pattern only for an ask.
    trigger:
      nonEmpty(input.requestedBy) || input.aim || input.asks
        ? 'request'
        : 'schedule',
    ...(input.aim
      ? {
          asks: [
            SearchAsk.of({
              id: CandidateId.of('ask_pattern'),
              name: CandidateName.searched('pattern'),
              hypothesis: Hypothesis.of(
                'The runs call bash, which the harness lacks.',
              ),
              requestedBy: null,
              from: 1,
            }),
          ],
        }
      : {}),
    ...(input.asks ? { asks: input.asks } : {}),
    requests: nonEmpty(input.requestedBy)
      ? [
          SearchRequest.of({
            candidateId: CandidateId.of('candidate_asked'),
            name: CandidateName.searched('asked'),
            requestedBy: UserId.of(input.requestedBy),
          }),
        ]
      : [],
    at: input.at ?? NOW,
    by: BY,
  });

  started.pullEvents();

  return started;
};

let nextSearchRun = 0;

export const searchRunIds = (): (() => RunId) => {
  nextSearchRun = 0;
  return () => RunId.of(`search_run_${++nextSearchRun}`);
};

export const PASSED = ChangeChecks.of([
  {
    repository: 'api',
    state: 'passed',
    skip: null,
    failedAt: [],
    spent: ModelSpent.of([], 0),
  },
]);

export const replayFor = (
  set: ReplaySet,
  id: string,
  candidateId: string,
  runSubset: readonly RunId[] | null,
  live = false,
  repeats = 1,
  searchId: SearchId | null = SEARCH_ID,
  pairwiseReferenceId: string | null = null,
): Replay => {
  const started = Replay.start({
    judge: A_TEAM_JUDGE,
    id: ReplayId.of(id),
    set: set.snapshot,
    candidate: candidateOf(live ? 'live' : 'searched', candidateId).asReplayed,
    baseline: live,
    ceiling: Money.ceiling(100, 'USD'),
    at: NOW,
    by: BY,
    ...(searchId ? { searchId } : {}),
    repeats,
    ...(runSubset ? { runSubset } : {}),
    ...(nonEmpty(pairwiseReferenceId)
      ? { pairwiseReferenceId: ReplayId.of(pairwiseReferenceId) }
      : {}),
  });

  started.pullEvents();

  return started;
};

export const REFERENCE_MET = JudgeVerdict.of({
  reference: true,
  claimResults: [],
  claims: [],
  passThreshold: 1,
  model: 'judge/model',
  reasons: [],
  guidance: null,
});

export const failedBeforeTheAgent = (replay: Replay): Replay => {
  const reserved = replay.reserving(
    slots(replay.entries.length),
    runIds(),
    NOW,
  );

  return reserved.entries.reduce((built, entry) => {
    const run = present(entry.run);

    return built
      .confirm(run, FINGERPRINT, NOW)
      .recordRunEnd(run, endOf('failed', { failure: 'prepare: git fetch' }))
      .recordReview(run, ChangeChecks.of([]), null, later(60_000))
      .measure(
        run,
        EntryMeasures.of({
          ms: 1_000,
          steps: 0,
          errors: null,
          changedLines: 0,
          harnessCost: null,
          metered: MeteredUse.NONE,
          runSpent: ModelSpent.of([], 0),
          tokens: {
            input: null,
            output: null,
            cacheRead: null,
            cacheWrite: null,
          },
        }),
        later(61_000),
      );
  }, reserved);
};

export const replayedAs = (
  replay: Replay,
  outcomeOf: (original: string, repeat: number) => RunResult,
  cost:
    | number
    | null
    | ((original: string, repeat: number) => number | null) = 1,
  currency = 'USD',
  verdictOf: (original: string, repeat: number) => JudgeVerdict = () =>
    REFERENCE_MET,
  ids: () => RunId = runIds(),
): Replay => {
  const reserved = replay.reserving(slots(replay.entries.length), ids, NOW);

  return reserved.entries.reduce((built, entry) => {
    const run = present(entry.run);
    const costed =
      typeof cost === 'function'
        ? cost(entry.original.value, entry.repeat)
        : cost;

    return built
      .confirm(run, FINGERPRINT, NOW)
      .recordRunEnd(run, endOf(outcomeOf(entry.original.value, entry.repeat)))
      .recordReview(run, PASSED, null, later(60_000))
      .measure(run, measuresOf(costed, 60_000, 10, currency), later(61_000))
      .recordVerdict(
        run,
        verdictOf(entry.original.value, entry.repeat),
        later(62_000),
      );
  }, reserved);
};

export const unjudgedAs = (
  replay: Replay,
  why: Unjudged = 'no-reference',
): Replay => {
  const reserved = replay.reserving(
    slots(replay.entries.length),
    runIds(),
    NOW,
  );

  return reserved.entries.reduce((built, entry) => {
    const run = present(entry.run);

    return built
      .confirm(run, FINGERPRINT, NOW)
      .recordRunEnd(run, endOf('completed'))
      .recordReview(run, PASSED, null, later(60_000))
      .measure(run, measuresOf(1, 60_000, 10, 'USD'), later(61_000))
      .recordJudgingFailure(run, why, later(62_000), BY);
  }, reserved);
};

export const CONCLUDING_CHECKS = ChangeChecks.of([
  {
    repository: 'api',
    state: 'passed',
    skip: null,
    failedAt: [],
    spent: ModelSpent.of([], 0),
  },
]);

export const CONCLUDING_VERDICT = JudgeVerdict.of({
  claimResults: [true, false],
  claims: ['It drains the queue.', 'It keeps the order.'],
  passThreshold: 1,
  model: 'judge/model',
  reference: true,
  reasons: [],
  guidance: null,
});

export const runOf = (replay: string, at: number): RunId =>
  RunId.of(`${replay}_run_${at}`);

export const concludedAll = (
  replay: Replay,
  options: {
    changedLines?: number;
    judged?: boolean;
    endedAt?: Date;
  } = {},
): Replay => {
  let built = replay.reserving(
    slots(replay.entries.length),
    (() => {
      let at = 0;
      return () => {
        const run = runOf(replay.id.value, at);
        at += 1;
        return run;
      };
    })(),
    NOW,
  );

  for (const entry of built.entries) {
    const run = present(entry.run);
    built = built
      .confirm(run, FINGERPRINT, NOW)
      .recordRunEnd(run, endOf('completed'))
      .measure(
        run,
        measuresOf(1, 60_000, 10, 'USD', options.changedLines ?? 4),
        later(61_000),
      )
      .recordReview(run, CONCLUDING_CHECKS, null, later(62_000));

    if (options.judged ?? true) {
      built = built.recordVerdict(
        run,
        CONCLUDING_VERDICT,
        options.endedAt ?? later(63_000),
      );
    }
  }

  built.pullEvents();
  return built;
};

export const pairVerdictOf = (outcome: PairOutcome): PairVerdict =>
  PairVerdict.of({
    outcome,
    model: 'judge/model',
    passes: [
      {
        ownShownFirst: true,
        outcome: outcome === 'tie' ? 'win' : outcome,
        reasons: [
          { text: 'It drains fast.', ownHunks: ['a#1'], theirHunks: ['b#1'] },
        ],
      },
      {
        ownShownFirst: false,
        outcome: outcome === 'tie' ? 'loss' : outcome,
        reasons: [],
      },
    ],
  });
