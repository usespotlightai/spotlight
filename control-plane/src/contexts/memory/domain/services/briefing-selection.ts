import type { TouchedContext } from '@memory/domain/value-objects/run-context';
import type { StandingMemory } from '@memory/domain/value-objects/standing-memory.vo';

const MAX_BRIEFED = 8;

const MAX_BRIEFED_LENGTH = 3_000;

const MAX_OMITTED = 20;

const TASK_WEIGHT = 3;

const COVERED_WEIGHT = 2;

const RECALLED_WEIGHT = 0.5;

const SPECIFICITY_WEIGHT = 0.25;

const STRONG_RANK = 0.1;

export interface BriefingCandidate {
  readonly memory: StandingMemory;
  readonly rank: number;
  readonly recalled: number;
}

export interface BriefingChoice {
  readonly briefed: readonly StandingMemory[];
  readonly omitted: readonly StandingMemory[];
}

const REPOSITORY_SPECIFICITY = 1;

const matchOf = (rank: number): number =>
  Math.min(1, Math.max(0, rank / STRONG_RANK));

const relevantAt = (
  candidate: BriefingCandidate,
  runContext: TouchedContext,
): boolean => {
  const { memory, rank } = candidate;

  return (
    memory.scope.appliesAt(runContext) &&
    (memory.scope.matches(runContext) || matchOf(rank) > 0)
  );
};

const specificityAt = (
  memory: StandingMemory,
  runContext: TouchedContext,
): number =>
  memory.scope.matches(runContext)
    ? memory.scope.specificity
    : REPOSITORY_SPECIFICITY;

const coversTouched = (
  memory: StandingMemory,
  runContext: TouchedContext,
): boolean => memory.scope.paths.length > 0 && memory.scope.matches(runContext);

const scoreOf = (
  candidate: BriefingCandidate,
  runContext: TouchedContext,
): number =>
  TASK_WEIGHT * matchOf(candidate.rank) +
  (coversTouched(candidate.memory, runContext) ? COVERED_WEIGHT : 0) +
  (candidate.recalled > 0 ? RECALLED_WEIGHT : 0) +
  SPECIFICITY_WEIGHT * specificityAt(candidate.memory, runContext);

const aboutTheTask = (
  candidate: BriefingCandidate,
  runContext: TouchedContext,
): boolean =>
  matchOf(candidate.rank) > 0 || coversTouched(candidate.memory, runContext);

export interface BriefingTaken {
  readonly count: number;
  readonly length: number;
}

const NOTHING_TAKEN: BriefingTaken = { count: 0, length: 0 };

export const selectForBriefing = (
  candidates: readonly BriefingCandidate[],
  runContext: TouchedContext,
  taken: BriefingTaken = NOTHING_TAKEN,
): BriefingChoice => {
  const ranked = candidates
    .filter((each) => relevantAt(each, runContext))
    .map((each) => ({
      memory: each.memory,
      about: aboutTheTask(each, runContext),
      score: scoreOf(each, runContext),
    }))
    .sort(
      (one, other) =>
        Number(other.about) - Number(one.about) ||
        other.score - one.score ||
        other.memory.stoodFrom.getTime() - one.memory.stoodFrom.getTime() ||
        one.memory.key.value.localeCompare(other.memory.key.value),
    )
    .map((each) => each.memory);
  const chosen: StandingMemory[] = [];
  let length = taken.length;

  for (const memory of ranked) {
    if (taken.count + chosen.length >= MAX_BRIEFED) {
      break;
    }

    if (length + memory.body.length > MAX_BRIEFED_LENGTH) {
      continue;
    }

    chosen.push(memory);
    length += memory.body.length;
  }

  return {
    briefed: chosen,
    omitted: ranked
      .filter((memory) => !chosen.includes(memory))
      .slice(0, MAX_OMITTED),
  };
};
