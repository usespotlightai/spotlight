import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import type { RateInterval } from '@replays/domain/services/bootstrap';
import {
  type GainEstimate,
  gainBetween,
  MIN_PAIRED_TASKS,
} from '@replays/domain/services/gain-estimate';
import { totalsOf } from '@replays/domain/services/replay-results';
import {
  noiseReadingOf,
  type ScoredCandidate,
  type SetNoiseReading,
  setNoiseOf,
} from '@replays/domain/services/set-noise';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { ChecksState } from '@replays/domain/value-objects/change-checks.vo';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ReplayOutcome } from '@replays/domain/value-objects/replay-outcome.vo';
import type { ReplayState } from '@replays/domain/value-objects/replay-state';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

const MIN_CHECKED_RUNS = 5;

export const HEALTH_SAMPLES_PER_GROUP = 3;

export interface HealthSampled {
  readonly id: { readonly value: string };
  readonly setId: { readonly value: string };
  readonly healthSampleGroup: { readonly value: string } | null;
  readonly sampledAt: Date;
  readonly startedAt: Date;
}

const newestSampleFirst = (one: HealthSampled, other: HealthSampled): number =>
  other.sampledAt.getTime() - one.sampledAt.getTime() ||
  (one.id.value < other.id.value ? 1 : -1);

const startedSampleFirst = (one: HealthSampled, other: HealthSampled): number =>
  one.startedAt.getTime() - other.startedAt.getTime() ||
  (one.id.value < other.id.value ? -1 : 1);

export const healthSamplesOf = <T extends HealthSampled>(
  replays: readonly T[],
): readonly T[] => {
  const groups = new Map<string, T[]>();

  for (const each of replays) {
    const group = each.healthSampleGroup;

    if (group !== null) {
      const key = `${each.setId.value}|${group.value}`;

      groups.set(key, [...(groups.get(key) ?? []), each]);
    }
  }

  return [...groups.values()]
    .flatMap((each) =>
      [...each].sort(newestSampleFirst).slice(0, HEALTH_SAMPLES_PER_GROUP),
    )
    .sort(startedSampleFirst);
};

export const SATURATED_ABOVE = 0.95;

export const JUDGE_UNSTABLE_BELOW = 0.8;

export interface HealthCandidate extends ScoredCandidate {
  readonly isOracle: boolean;
  readonly basedOn: StationFingerprint;
}

interface SetSaturation {
  readonly replayId: ReplayId;
  readonly rate: number;
  readonly interval: RateInterval | null;
  readonly saturated: boolean;
  readonly measuredAt: Date;
}

export interface JudgeConsistency {
  readonly replayId: ReplayId;
  readonly compared: number;
  readonly agreed: number;
  readonly pending: number;
  readonly agreement: number | null;
  readonly unstable: boolean;
  // Every second judging is back and none has two verdicts to compare, as when the team's judge changed meanwhile: only another calibration reads it.
  readonly unread: boolean;
  readonly readAt: Date;
  // A newer replay of the live config, of the kind a calibration reads, by when it ended, whose runs are not all judged twice yet: the reading above is older than the station's.
  readonly newer: { readonly replayId: ReplayId; readonly at: Date } | null;
  // Read under a config live before this one, as no replay of this one has read the judge yet (DOP-77).
  readonly earlierConfig: boolean;
  // A replay of the live config is having its runs judged twice.
  readonly measuring: boolean;
}

interface FlakyCheck {
  readonly taskId: TaskId;
  readonly original: RunId;
  readonly run: RunId;
  readonly first: ChecksState;
  readonly recheck: ChecksState;
}

interface CheckConsistency {
  readonly replayId: ReplayId;
  readonly rechecked: number;
  readonly pending: number;
  readonly flaky: readonly FlakyCheck[];
}

export interface OracleReading {
  readonly replayId: ReplayId;
  readonly candidateId: CandidateId;
  readonly repeats: number;
  readonly state: ReplayState;
  readonly referenceReplayId: ReplayId | null;
  readonly referenceState: ReplayState | 'gone' | null;
  readonly answered: number;
  readonly live: number | null;
  readonly withAnswer: number | null;
  readonly gain: GainEstimate | null;
  readonly roomToImprove: boolean | null;
}

export interface SetHealth {
  readonly noise: SetNoiseReading | null;
  readonly saturation: SetSaturation | null;
  readonly judge: JudgeConsistency | null;
  readonly checks: CheckConsistency | null;
  readonly oracle: OracleReading | null;
}

export const UNREAD_HEALTH: SetHealth = {
  noise: null,
  saturation: null,
  judge: null,
  checks: null,
  oracle: null,
};

const newestFirst = (one: ReplayOutcome, other: ReplayOutcome): number =>
  (other.endedAt ?? other.startedAt).getTime() -
  (one.endedAt ?? one.startedAt).getTime();

const candidateOf = (
  replay: ReplayOutcome,
  candidates: readonly HealthCandidate[],
): HealthCandidate | null =>
  candidates.find((each) => each.id.equals(replay.candidateId)) ?? null;

// The config a whole-set replay of a live config replayed, outside a search but for its calibration.
const wholeLiveConfigOf = (
  replay: ReplayOutcome,
  candidates: readonly ScoredCandidate[],
): StationFingerprint | null => {
  const candidate = candidates.find((each) =>
    each.id.equals(replay.candidateId),
  );

  return replay.runSubset === null &&
    (replay.searchId === null || replay.calibration) &&
    candidate?.isLive === true
    ? candidate.fingerprint
    : null;
};

const isWholeLive = (
  replay: ReplayOutcome,
  candidates: readonly ScoredCandidate[],
  liveFingerprint: StationFingerprint,
): boolean =>
  wholeLiveConfigOf(replay, candidates)?.equals(liveFingerprint) === true;

const VALID_CALIBRATION_STATES: readonly ReplayState[] = [
  'queued',
  'running',
  'finished',
];

const coversSet = (replay: ReplayOutcome, set: ReplaySet): boolean =>
  replay.originals.length === set.runs.length &&
  set.runs.every((run) => replay.originals.some((each) => each.equals(run)));

// A search calibrates unless a calibration of the live config, by hand or a
// search's, already reads or measures the set as it is: both judge and check
// their runs twice (DOP-77).
export const wantsCalibration = (
  set: ReplaySet,
  replays: readonly ReplayOutcome[],
  candidates: readonly ScoredCandidate[],
  liveFingerprint: StationFingerprint,
): boolean =>
  set.entries.length >= MIN_CHECKED_RUNS &&
  !replays.some(
    (each) =>
      each.calibration &&
      VALID_CALIBRATION_STATES.includes(each.current) &&
      isWholeLive(each, candidates, liveFingerprint) &&
      coversSet(each, set),
  );

// A judge held from an earlier config is being read: a calibration of the live config under way judges its runs twice once it ends.
export const measuredUnderway = (
  health: SetHealth,
  replays: readonly ReplayOutcome[],
  candidates: readonly ScoredCandidate[],
  liveFingerprint: StationFingerprint,
): SetHealth =>
  health.judge?.earlierConfig === true &&
  !health.judge.measuring &&
  replays.some(
    (each) =>
      each.calibration &&
      (each.current === 'queued' || each.current === 'running') &&
      isWholeLive(each, candidates, liveFingerprint),
  )
    ? { ...health, judge: { ...health.judge, newer: null, measuring: true } }
    : health;

const saturationOf = (live: readonly ReplayOutcome[]): SetSaturation | null => {
  for (const replay of live) {
    const totals = totalsOf(replay);

    if (totals.successRate !== null && replay.endedAt) {
      return {
        replayId: replay.id,
        rate: totals.successRate,
        interval: totals.interval,
        saturated: totals.successRate > SATURATED_ABOVE,
        measuredAt: replay.endedAt,
      };
    }
  }

  return null;
};

const endedAt = (replay: ReplayOutcome): Date =>
  replay.endedAt ?? replay.startedAt;

const judgedTwice = (replay: ReplayOutcome): boolean =>
  replay.entries.some((each) => each.secondJudging !== null);

// A run judged once, or judged a second time still: the replay can still read the judge.
const toJudgeTwice = (replay: ReplayOutcome): boolean =>
  replay.entries.some(
    (each) =>
      (each.secondJudging === null && each.verdict !== null) ||
      each.secondJudging?.pending === true,
  );

// Every second judging is back, and at least one with a verdict to compare.
const judgedBack = (replay: ReplayOutcome): boolean =>
  replay.entries.every((each) => each.secondJudging?.pending !== true) &&
  replay.entries.some((each) => each.judgeAgreed !== null);

const judgeConsistencyOf = (
  calibration: ReplayOutcome,
  newest: ReplayOutcome | null,
): JudgeConsistency | null => {
  const requested = calibration.entries.filter(
    (each) => each.secondJudging !== null,
  );

  if (requested.length === 0) {
    return null;
  }

  const compared = requested.filter((each) => each.judgeAgreed !== null);
  const agreed = compared.filter((each) => each.judgeAgreed === true).length;
  const agreement = compared.length > 0 ? agreed / compared.length : null;
  const pending = requested.filter(
    (each) => each.secondJudging?.pending === true,
  ).length;

  return {
    replayId: calibration.id,
    compared: compared.length,
    agreed,
    pending,
    agreement,
    unstable: agreement !== null && agreement < JUDGE_UNSTABLE_BELOW,
    unread: agreement === null && pending === 0,
    readAt: endedAt(calibration),
    newer:
      newest && !newest.id.equals(calibration.id)
        ? { replayId: newest.id, at: endedAt(newest) }
        : null,
    earlierConfig: false,
    measuring: false,
  };
};

// The judge is read on the newest replay of the live config whose runs were
// judged twice, all of them back, else still coming; against the newest one
// a calibration reads, so a reading older than the station's says so.
const judgeOf = (live: readonly ReplayOutcome[]): JudgeConsistency | null => {
  const twice = live.filter(judgedTwice);
  const read = twice.find(judgedBack) ?? firstOf(twice);
  const newest = live.find((each) => each.repeats >= 2) ?? null;

  return read
    ? judgeConsistencyOf(
        read,
        newest && endedAt(newest) > endedAt(read) && toJudgeTwice(newest)
          ? newest
          : null,
      )
    : null;
};

// Until a replay of the live config reads the judge, an unstable reading
// under a config live before it still holds, so a changed judge is never
// taken as stable on silence; a stable one does not hold (DOP-77).
const judgeUnderOf = (
  live: readonly ReplayOutcome[],
  earlier: readonly ReplayOutcome[],
): JudgeConsistency | null => {
  const current = judgeOf(live);

  // Read in full: a few second verdicts back do not lift the hold.
  if (current && current.agreement !== null && current.pending === 0) {
    return current;
  }

  const before = judgeOf(earlier);

  if (!before?.unstable) {
    return current;
  }

  const measuring = (current?.pending ?? 0) > 0;
  const newest = measuring
    ? null
    : (live.find((each) => each.repeats >= 2 && toJudgeTwice(each)) ?? null);

  return {
    ...before,
    newer: newest && { replayId: newest.id, at: endedAt(newest) },
    earlierConfig: true,
    measuring,
  };
};

const checksOf = (calibration: ReplayOutcome): CheckConsistency | null => {
  const requested = calibration.entries.filter((each) => each.recheck !== null);

  if (requested.length === 0) {
    return null;
  }

  return {
    replayId: calibration.id,
    rechecked: requested.filter((each) => each.checksFlipped !== null).length,
    pending: requested.filter((each) => each.recheck?.pending === true).length,
    flaky: requested.flatMap((each) =>
      each.checksFlipped && each.run && each.checks && each.recheck
        ? [
            {
              taskId: each.taskId,
              original: each.original,
              run: each.run,
              first: each.checks.state,
              recheck: each.recheck.state,
            },
          ]
        : [],
    ),
  };
};

const oracleOf = (
  oracle: ReplayOutcome,
  candidate: HealthCandidate,
  replays: readonly ReplayOutcome[],
  minGain: number,
): OracleReading => {
  const against = oracle.referenceReplayId
    ? (replays.find(
        (each) => oracle.referenceReplayId?.equals(each.id) === true,
      ) ?? null)
    : null;
  const compared =
    against?.current === 'finished' && oracle.current === 'finished'
      ? against
      : null;
  const answered = oracle.runSubset ?? null;
  const gain = compared && gainBetween(oracle, compared, minGain, answered);

  return {
    replayId: oracle.id,
    candidateId: candidate.id,
    repeats: oracle.repeats,
    state: oracle.current,
    referenceReplayId: oracle.referenceReplayId,
    referenceState: oracle.referenceReplayId
      ? (against?.current ?? 'gone')
      : null,
    answered:
      answered?.length ??
      new Set(oracle.entries.map((each) => each.original.value)).size,
    live: compared ? totalsOf(compared, answered).successRate : null,
    withAnswer: compared ? totalsOf(oracle, answered).successRate : null,
    gain,
    roomToImprove:
      gain && gain.tasks >= MIN_PAIRED_TASKS
        ? gain.significance === 'better'
        : null,
  };
};

export const missingReferencesOf = <
  T extends {
    readonly id: ReplayId;
    readonly referenceReplayId: ReplayId | null;
  },
>(
  read: readonly T[],
): readonly ReplayId[] =>
  read.flatMap((each) =>
    each.referenceReplayId &&
    !read.some((other) => each.referenceReplayId?.equals(other.id) === true)
      ? [each.referenceReplayId]
      : [],
  );

export const healthReplaysOf = <T extends HealthSampled>(
  read: readonly T[],
  references: readonly T[],
  setId: { readonly value: string },
): readonly T[] =>
  [...read, ...references].filter((each) => each.setId.value === setId.value);

export const setHealthOf = (
  replays: readonly ReplayOutcome[],
  candidates: readonly HealthCandidate[],
  liveFingerprint: StationFingerprint | null,
  minGain: number,
): SetHealth => {
  if (!liveFingerprint) {
    return UNREAD_HEALTH;
  }

  const newest = [...replays].sort(newestFirst);
  const live = newest.filter(
    (each) =>
      each.current === 'finished' &&
      isWholeLive(each, candidates, liveFingerprint),
  );
  const earlier = newest.filter(
    (each) =>
      each.current === 'finished' &&
      wholeLiveConfigOf(each, candidates)?.equals(liveFingerprint) === false,
  );
  const calibration = live.find((each) => each.calibration) ?? null;
  const oracle =
    firstOf(
      newest.flatMap((each) => {
        const candidate = candidateOf(each, candidates);

        return candidate?.isOracle && candidate.basedOn.equals(liveFingerprint)
          ? [{ replay: each, candidate }]
          : [];
      }),
    ) ?? null;

  const noise = setNoiseOf(replays, candidates, liveFingerprint);

  return {
    noise: noise && noiseReadingOf(noise, minGain),
    saturation: saturationOf(live),
    judge: judgeUnderOf(live, earlier),
    checks: calibration && checksOf(calibration),
    oracle:
      oracle && oracleOf(oracle.replay, oracle.candidate, replays, minGain),
  };
};
