import { replayPairsOf } from '@replays/domain/services/replay-calibration';
import { repeatsByOriginal } from '@replays/domain/services/replay-results';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ReplayOutcome } from '@replays/domain/value-objects/replay-outcome.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { firstOf } from '@shared-kernel/domain/item-at';

const ROUNDING = 1e-9;

const ONE_REPEAT = 1;

export interface SetNoise {
  readonly replayId: ReplayId;
  readonly fingerprint: StationFingerprint;
  readonly repeats: number;
  readonly perRepeat: readonly number[];
  readonly spread: number;
  readonly flippedTasks: readonly string[];
  // Tasks whose first two scored repeats were read, and those of them that disagreed: the A/A the noise gate reads.
  readonly pairedTasks: number;
  readonly discordantTasks: number;
  readonly measuredAt: Date;
}

export interface SetNoiseReading extends SetNoise {
  readonly noisyInOneRepeat: boolean;
}

const neededRepeatsFor = (spread: number, minGain: number): number =>
  Math.max(1, Math.ceil((spread / minGain) ** 2 - ROUNDING));

export const isNoisyAt = (
  spread: number,
  minGain: number,
  repeats: number,
): boolean => neededRepeatsFor(spread, minGain) > repeats;

export const noiseReadingOf = (
  noise: SetNoise,
  minGain: number,
): SetNoiseReading => ({
  ...noise,
  noisyInOneRepeat: isNoisyAt(noise.spread, minGain, ONE_REPEAT),
});

export interface ScoredCandidate {
  readonly id: CandidateId;
  readonly isLive: boolean;
  readonly fingerprint: StationFingerprint;
}

const newestFirst = (one: ReplayOutcome, other: ReplayOutcome): number =>
  (other.endedAt?.getTime() ?? 0) - (one.endedAt?.getTime() ?? 0);

const rateOfRepeat = (replay: ReplayOutcome, repeat: number): number | null => {
  const judged = replay.entries.filter(
    (each) =>
      each.repeat === repeat &&
      each.hasEnded &&
      each.concluded &&
      each.succeeded !== null,
  );

  return judged.length === 0
    ? null
    : judged.filter((each) => each.succeeded === true).length / judged.length;
};

const flippedIn = (replay: ReplayOutcome): readonly string[] => [
  ...new Set(
    [...repeatsByOriginal(replay.entries).values()].flatMap((repeats) => {
      const verdicts = new Set(
        repeats
          .filter(
            (each) =>
              each.hasEnded && each.concluded && each.succeeded !== null,
          )
          .map((each) => each.succeeded),
      );
      const first = firstOf(repeats);

      return verdicts.size > 1 && first ? [first.taskId.value] : [];
    }),
  ),
];

const noiseIn = (
  replay: ReplayOutcome,
  fingerprint: StationFingerprint,
): SetNoise | null => {
  const perRepeat = Array.from(
    { length: replay.repeats },
    (_, index) => index + 1,
  ).flatMap((repeat) => {
    const rate = rateOfRepeat(replay, repeat);

    return rate === null ? [] : [rate];
  });

  if (perRepeat.length < 2 || !replay.endedAt) {
    return null;
  }

  const pairs = replayPairsOf(replay.entries);

  return {
    replayId: replay.id,
    fingerprint,
    repeats: replay.repeats,
    perRepeat,
    spread: Math.max(...perRepeat) - Math.min(...perRepeat),
    flippedTasks: flippedIn(replay),
    pairedTasks: pairs.length,
    discordantTasks: pairs.filter((each) => each.discordant).length,
    measuredAt: replay.endedAt,
  };
};

export const setNoiseOf = (
  replays: readonly ReplayOutcome[],
  candidates: readonly ScoredCandidate[],
  liveFingerprint: StationFingerprint,
): SetNoise | null => {
  for (const replay of [...replays].sort(newestFirst)) {
    const candidate = candidates.find((each) =>
      each.id.equals(replay.candidateId),
    );

    if (
      replay.current !== 'finished' ||
      replay.repeats < 2 ||
      !candidate?.isLive ||
      !candidate.fingerprint.equals(liveFingerprint)
    ) {
      continue;
    }

    const noise = noiseIn(replay, candidate.fingerprint);

    if (noise) {
      return noise;
    }
  }

  return null;
};
