import { InvalidSearchError } from '@replays/domain/exceptions/invalid-search.error';
import {
  costLadderOf,
  fundedRungsOf,
  ladderCandidatesOf,
} from '@replays/domain/services/cost-ladder';
import { upperTailOf } from '@replays/domain/services/sign-test';
import type { Block } from '@replays/domain/value-objects/block-shape';
import {
  type ClaimMarks,
  isClaimMarks,
  ONE_CLAIM_MARK,
} from '@replays/domain/value-objects/judging-attempt';
import { PAIRED_REPEATS } from '@replays/domain/value-objects/replay-repeats';
import type { StationChange } from '@replays/domain/value-objects/station-changes.vo';
import {
  fieldOf,
  provedUnused,
  stillConfigured,
  type UnusedPart,
} from '@replays/domain/value-objects/unused-part';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { MAX_CLAIM_LENGTH } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { SearchableField } from '@shared-kernel/domain/value-objects/searchable-field';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

// `conditional`: a noisy signal, which counts as reproduced only when the pattern's tasks show it more often than the other tasks; `no`: no replay can show the pattern.
export type SignalGate = 'yes' | 'conditional' | 'no';

// replay: a seed replay of the pattern's tasks decides whether replay can prove a fix. canary: it cannot, so the search only proposes a change for a canary, bounding its loss on the other tasks.
export type PatternProof = 'replay' | 'canary';

// What the seed's replays showed: on the pattern's tasks, and on the other tasks of the set for the base rate.
export interface PatternReproduction {
  readonly tasks: number;
  readonly shown: number;
  readonly scored: number;
  readonly otherShown: number;
  readonly otherScored: number;
  // The other tasks scored; absent on reproductions kept before it was counted.
  readonly otherTasks?: number;
  // The replays of the pattern's tasks whose agent never started, so none was scored; absent on reproductions kept before R9.
  readonly unstarted?: number;
}

// How often the pattern came before the search: the tasks it was found on, over how many days.
export interface PatternRecent {
  readonly tasks: number;
  readonly days: number;
}

export interface PatternRun {
  readonly runId: RunId;
  readonly taskId: TaskId;
}

// Task-bound: it recurs on its own tasks, so replay can prove a fix on new ones. Station-wide: it shows on most runs of every task, so replay can prove a fix on any task. Rate: neither, so only a canary can. Unmeasured: no seed replay of its tasks could be scored, or fewer than half of them started.
export type PatternFailureKind =
  | 'task-bound'
  | 'station-wide'
  | 'rate'
  | 'unmeasured';

// Why a rate failure is one: it showed in fewer than half the replays of its own tasks, no more often on them than on the other tasks, or on every replay of too few to tell from chance.
export type PatternRateCause = 'rare' | 'unbound' | 'too-few';

// Why the seed could not class the pattern: more of its replays of the pattern's tasks never started than were scored, or none was scored.
export type PatternUnmeasuredCause = 'unstarted' | 'unscored';

// The one-sided exact test that a rate is above one half, at 0.05: 5 of 5 replays pass it, 4 of 4 do not.
const MOSTLY_ALPHA = 0.05;

// Repeats of one task are alike, so a station-wide pattern shows on at least this many tasks on each side.
export const LEAST_WIDE_TASKS = 2;

// The fewest replays on which showing every time passes the test above one half.
const LEAST_MOSTLY_RUNS = (() => {
  let runs = 1;

  while (upperTailOf(runs, runs) > MOSTLY_ALPHA) {
    runs += 1;
  }

  return runs;
})();

// A seed cut after its pairs can class station-wide on this many tasks a side.
export const CLASSING_TASKS = Math.max(
  LEAST_WIDE_TASKS,
  Math.ceil(LEAST_MOSTLY_RUNS / PAIRED_REPEATS),
);

const rateOf = (shown: number, scored: number): number =>
  scored === 0 ? 0 : shown / scored;

const counted = (count: number): boolean =>
  Number.isSafeInteger(count) && count >= 0;

// Runs whose agent never started tell nothing either way; with more of them than scored runs, what was scored is too little to class the pattern.
const unmeasuredCauseOf = (
  found: PatternReproduction,
): PatternUnmeasuredCause | null => {
  if (found.scored < (found.unstarted ?? 0)) {
    return 'unstarted';
  }

  return found.scored === 0 ? 'unscored' : null;
};

const showsOnMost = (shown: number, scored: number): boolean =>
  scored > 0 && upperTailOf(shown, scored) <= MOSTLY_ALPHA;

/**
 * The pattern a search was asked to fix, fixed before any proposer runs: its
 * per-run signal as maintenance registered it, the tasks and runs it was
 * found on, and once the seed's replays end, whether they reproduce it.
 */
export class PatternAim {
  private constructor(
    readonly code: string,
    readonly shows: string,
    readonly gate: SignalGate,
    readonly tasks: readonly TaskId[],
    readonly runs: readonly PatternRun[],
    readonly reproduction: PatternReproduction | null,
    readonly proof: PatternProof,
    // The skills and tools the pattern proved no run used: its fix may remove them.
    readonly unused: readonly UnusedPart[],
    readonly recent: PatternRecent | null,
    // Its signal is a failing tool call: a fix shows as fewer tool errors.
    readonly countsToolErrors: boolean,
    // A judge marks this claim on each of the search's replayed runs: a run shows the pattern where its marks fail it, and tells nothing where two disagree.
    readonly claim: string | null,
    // How many times: once, or twice on a search started before R11-P1-78, which keeps reading both so its runs all read alike.
    readonly claimMarks: ClaimMarks,
    // Too few new tasks would come in time to gate a fix: its seed tells whether the tasks it holds out can, before a canary must.
    readonly quiet: boolean,
    // The station's replays do not track live work, so only a low-risk change is tried, and only a canary of live work proves it.
    readonly replaysUntrusted: boolean,
    // Its signal is a run's cost, so its fix is a cheaper config.
    readonly lowersCost: boolean,
    // The cheaper models its search tries, one candidate each, cheapest first (R11-P2-75).
    readonly ladder: readonly string[],
  ) {}

  static of(input: {
    code: string;
    shows: string;
    gate: SignalGate;
    tasks: readonly TaskId[];
    runs: readonly PatternRun[];
    reproduction?: PatternReproduction | null;
    proof?: PatternProof;
    unused?: readonly UnusedPart[];
    recent?: PatternRecent | null;
    countsToolErrors?: boolean;
    claim?: string | null;
    claimMarks?: ClaimMarks;
    quiet?: boolean;
    replaysUntrusted?: boolean;
    lowersCost?: boolean;
    ladder?: readonly string[];
  }): PatternAim {
    const proof = input.proof ?? 'replay';
    const ladder = input.ladder ?? [];
    const recent = input.recent ?? null;

    if (
      recent !== null &&
      !(
        Number.isInteger(recent.tasks) &&
        recent.tasks >= 0 &&
        Number.isFinite(recent.days) &&
        recent.days > 0
      )
    ) {
      throw new InvalidSearchError(
        'counts the tasks its pattern came on over some days',
      );
    }

    if (
      !nonEmpty(input.code.trim()) ||
      !nonEmpty(input.shows.trim()) ||
      (input.claim !== undefined &&
        input.claim !== null &&
        (!nonEmpty(input.claim.trim()) ||
          input.claim.length > MAX_CLAIM_LENGTH))
    ) {
      throw new InvalidSearchError(
        'aims at a pattern only with its signal, what it shows, and any claim as a judge can mark it',
      );
    }
    if (input.claimMarks !== undefined && !isClaimMarks(input.claimMarks)) {
      throw new InvalidSearchError('marks its claim once or twice a run');
    }
    if (proof === 'canary' && input.reproduction && input.quiet !== true) {
      throw new InvalidSearchError(
        'replays no pattern task when it proposes a change for a canary, unless its seed found replay cannot prove its fix',
      );
    }
    if (
      input.replaysUntrusted === true &&
      !(proof === 'canary' && (input.unused ?? []).length > 0)
    ) {
      throw new InvalidSearchError(
        'goes on without trusted replays only for a low-risk change a canary proves',
      );
    }
    if (
      ladder.length > 0 &&
      (input.lowersCost !== true ||
        proof !== 'replay' ||
        new Set(ladder).size !== ladder.length ||
        !ladder.every((each) => nonEmpty(each.trim())))
    ) {
      throw new InvalidSearchError(
        'steps down to cheaper models, each once, only for a cost pattern it proves by replay',
      );
    }
    if (proof === 'replay' && input.gate === 'no') {
      throw new InvalidSearchError(
        'proves a fix by replay only for a pattern a replay can show',
      );
    }
    if (
      (proof === 'replay' && input.tasks.length === 0) ||
      !input.runs.every((run) =>
        input.tasks.some((task) => task.equals(run.taskId)),
      )
    ) {
      throw new InvalidSearchError(
        'aims at a pattern found on some task, with runs of its tasks only',
      );
    }

    const reproduction = input.reproduction ?? null;

    if (
      reproduction !== null &&
      (![
        reproduction.tasks,
        reproduction.shown,
        reproduction.scored,
        reproduction.otherShown,
        reproduction.otherScored,
        reproduction.otherTasks ?? 0,
        reproduction.unstarted ?? 0,
      ].every(counted) ||
        reproduction.shown > reproduction.scored ||
        reproduction.otherShown > reproduction.otherScored ||
        reproduction.tasks > reproduction.scored ||
        (reproduction.otherTasks ?? 0) > reproduction.otherScored)
    ) {
      throw new InvalidSearchError(
        'counts no more replays showing its pattern than it scored',
      );
    }

    return new PatternAim(
      input.code,
      input.shows,
      input.gate,
      [...input.tasks],
      input.runs.map((each) => ({ ...each })),
      reproduction,
      proof,
      (input.unused ?? []).map((each) => ({ ...each })),
      recent && { ...recent },
      input.countsToolErrors ?? false,
      input.claim ?? null,
      input.claimMarks ?? ONE_CLAIM_MARK,
      input.quiet ?? false,
      input.replaysUntrusted ?? false,
      input.lowersCost ?? false,
      [...ladder],
    );
  }

  private with(changes: {
    reproduction?: PatternReproduction | null;
    proof?: PatternProof;
    quiet?: boolean;
    replaysUntrusted?: boolean;
    ladder?: readonly string[];
    unused?: readonly UnusedPart[];
  }): PatternAim {
    return PatternAim.of({
      code: this.code,
      shows: this.shows,
      gate: this.gate,
      tasks: this.tasks,
      runs: this.runs,
      reproduction: this.reproduction,
      proof: this.proof,
      unused: this.unused,
      recent: this.recent,
      countsToolErrors: this.countsToolErrors,
      claim: this.claim,
      claimMarks: this.claimMarks,
      quiet: this.quiet,
      replaysUntrusted: this.replaysUntrusted,
      lowersCost: this.lowersCost,
      ladder: this.ladder,
      ...changes,
    });
  }

  // Its search tries these cheaper models, cheapest first, and stops at the first that passes (R11-P2-75).
  steppingDown(ladder: readonly string[]): PatternAim {
    return this.with({ ladder });
  }

  // Its search removes no unused part of a field it keeps.
  keeping(keep: readonly SearchableField[]): PatternAim {
    return this.with({
      unused: this.unused.filter((each) => !keep.includes(fieldOf(each))),
    });
  }

  // Whether its search, which an agent runs for Spotlight's ask, steps down a cost ladder: a cost pattern proven by replay (R11-P2-75), where the search may change the model.
  mayStepDown(input: {
    readonly askedBySpotlight: boolean;
    readonly agentless: boolean;
    readonly keep: readonly SearchableField[];
  }): boolean {
    return (
      this.lowersCost &&
      this.proof === 'replay' &&
      input.askedBySpotlight &&
      !input.agentless &&
      !input.keep.includes('model')
    );
  }

  // Steps down the cheaper models the station's harness runs, from the live model.
  climbingDownFrom(live: unknown, models: readonly string[]): PatternAim {
    return this.lowersCost &&
      this.proof === 'replay' &&
      typeof live === 'string'
      ? this.steppingDown(costLadderOf(live, models))
      : this;
  }

  // The rungs its plan funds: the nearest the live model, when the plan holds fewer candidates than the ladder.
  fundedBy(perIteration: number): PatternAim {
    return this.stepsDownTheLadder
      ? this.steppingDown(fundedRungsOf(this.ladder, perIteration))
      : this;
  }

  get stepsDownTheLadder(): boolean {
    return this.ladder.length > 0;
  }

  // One agent iteration proposes the change a canary tries, or a candidate per rung of a cost ladder.
  get searchesInOneIteration(): boolean {
    return this.provesOnCanary || this.stepsDownTheLadder;
  }

  // The candidates its one iteration proposes: one per rung; null off a ladder.
  get ladderCandidates(): number | null {
    return this.stepsDownTheLadder ? ladderCandidatesOf(this.ladder) : null;
  }

  // The rung of its ladder: the model changed to that one, and at most the effort with it.
  isRung(changes: readonly StationChange[], rung: string): boolean {
    const models = changes.filter((each) => each.part === 'model');
    const model = firstOf(models);

    return (
      models.length === 1 &&
      model?.kind === 'changed' &&
      model.now === rung &&
      changes.every((each) => each.part === 'model' || each.part === 'effort')
    );
  }

  get provesOnCanary(): boolean {
    return this.proof === 'canary';
  }

  // The claim the search's replays have the judge mark: none when it proposes for a canary, which replays none of the pattern's tasks.
  get judgedClaim(): string | null {
    return this.provesOnCanary ? null : this.claim;
  }

  // The judge marks that claim on every run of the search's replays, each mark a judging session beside the run's own (R11-P1-78).
  get claimMarksPerRun(): number {
    return nonEmpty(this.judgedClaim) ? this.claimMarks : 0;
  }

  // The set entries a search splits: all of them, or, proposing for a canary, those outside the pattern's tasks, which no replay can show it on.
  splitOf<Entry extends { readonly taskId: TaskId }>(
    entries: readonly Entry[],
  ): readonly Entry[] {
    return this.provesOnCanary
      ? entries.filter((each) => !this.isPatternTask(each.taskId))
      : entries;
  }

  isPatternTask(taskId: TaskId): boolean {
    return this.tasks.some((each) => each.equals(taskId));
  }

  // The tasks a fix is screened on: every task once the seed classed the pattern station-wide, as it shows on most runs of each; else the pattern's own.
  screensOn(taskId: TaskId): boolean {
    return this.failureKind === 'station-wide' || this.isPatternTask(taskId);
  }

  reproducedAs(reproduction: PatternReproduction): PatternAim {
    return this.with({ reproduction });
  }

  // Replay could show it, but neither new tasks nor, at a quiet station, the tasks its seed held out could gate a fix: a canary proves it instead.
  forCanary(): PatternAim {
    return this.with({ proof: 'canary', ladder: [] });
  }

  /**
   * Low risk, the one rule for it: proposed for a canary, the fix only removes
   * skills or tools the pattern proved no run used. Prompt, model and effort
   * changes are never low risk.
   */
  get aimsAtLowRiskChange(): boolean {
    return this.provesOnCanary && this.unused.length > 0;
  }

  // A change is low risk when it only removes skills or tools the pattern proved no run used.
  isLowRisk(changes: readonly StationChange[]): boolean {
    return (
      this.aimsAtLowRiskChange &&
      changes.length > 0 &&
      changes.every(
        (each) =>
          each.kind === 'removed' &&
          provedUnused(this.unused, each.part, each.name),
      )
    );
  }

  // The config has none of the unused parts it names.
  leavesNothingToRemove(config: Block): boolean {
    return (
      this.unused.length > 0 &&
      stillConfigured(this.unused, config).length === 0
    );
  }

  // The station's replays do not track live work: its low-risk change goes on to a canary of live work, which proves it instead.
  withoutReplayTrust(): PatternAim {
    return this.with({ replaysUntrusted: true });
  }

  // Too few new tasks would come in time to gate a fix: its seed first tells whether its held-out tasks can.
  atQuietStation(): PatternAim {
    return this.with({ quiet: true });
  }

  // It set out to prove its fix by replay, so its seed replays the pattern's tasks to class it, though the seed may since have found only a canary can. Proposing for a canary from the start, a seed replays them only to calibrate the station.
  get setOutToProveByReplay(): boolean {
    return !this.provesOnCanary || this.reproduction !== null;
  }

  // The new tasks it would show on within the wait, at the rate it came before.
  tasksExpectedIn(days: number): number | null {
    const { recent } = this;

    return recent && (recent.tasks / recent.days) * days;
  }

  // The seed must show it in at least half its replays of the pattern's tasks; a conditional signal, also above the other tasks. Shown on most replays of both its own and the other tasks, it is station-wide, whatever its gate.
  get failureKind(): PatternFailureKind | null {
    const found = this.reproduction;

    if (found === null) {
      return null;
    }
    if (unmeasuredCauseOf(found) !== null) {
      return 'unmeasured';
    }
    if (
      found.tasks >= LEAST_WIDE_TASKS &&
      (found.otherTasks ?? 0) >= LEAST_WIDE_TASKS &&
      showsOnMost(found.shown, found.scored) &&
      showsOnMost(found.otherShown, found.otherScored)
    ) {
      return 'station-wide';
    }

    return this.causeOfRate === null ? 'task-bound' : 'rate';
  }

  get unmeasuredCause(): PatternUnmeasuredCause | null {
    const found = this.reproduction;

    return found && unmeasuredCauseOf(found);
  }

  get rateCause(): PatternRateCause | null {
    return this.failureKind === 'rate' ? this.causeOfRate : null;
  }

  private get causeOfRate(): PatternRateCause | null {
    const found = this.reproduction;

    if (found === null || unmeasuredCauseOf(found) !== null) {
      return null;
    }
    if (found.shown === 0 || found.shown * 2 < found.scored) {
      return 'rare';
    }

    if (
      this.gate !== 'conditional' ||
      rateOf(found.shown, found.scored) >
        rateOf(found.otherShown, found.otherScored)
    ) {
      return null;
    }

    return found.shown === found.scored &&
      found.otherShown === found.otherScored &&
      (found.scored < LEAST_MOSTLY_RUNS ||
        found.tasks < LEAST_WIDE_TASKS ||
        found.otherScored < LEAST_MOSTLY_RUNS ||
        (found.otherTasks ?? 0) < LEAST_WIDE_TASKS)
      ? 'too-few'
      : 'unbound';
  }
}
