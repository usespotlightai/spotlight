import type { PatternSignalsPort } from '@replays/application/ports/pattern-signals.port';
import type {
  ReplayCheck,
  ReusedEvidence,
} from '@replays/domain/aggregates/replay-check.aggregate';
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import {
  baselineFor,
  currentBaselineFor,
} from '@replays/domain/services/baseline';
import {
  type CheckPatternReading,
  checkPatternComparisonsOf,
  checkPatternReadingOf,
  checkPatternRunsOf,
  replayEnded,
} from '@replays/domain/services/check-pattern-reading';
import {
  checkedOutcomeOf,
  type ReusedOutcome,
} from '@replays/domain/services/checked-outcome';
import type { SignalledRun } from '@replays/domain/services/pattern-recurrence';
import {
  type CheckEvaluation,
  evaluationOf,
} from '@replays/domain/services/replay-check-result';
import { unstartedTasksOf } from '@replays/domain/services/started-runs';
import type { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ReplayOutcome } from '@replays/domain/value-objects/replay-outcome.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export interface EvaluatedCheck {
  readonly evaluation: CheckEvaluation;
  readonly replay: Replay | null;
  readonly outcome: ReplayOutcome | null;
  readonly baseline: Replay | null;
  // While its own replay does not exist yet: the baseline it will measure against, if there is one.
  readonly baselineToUse: Replay | null;
  readonly set: ReplaySet | null;
  readonly reusedEvidence: ReusedEvidence | null;
}

interface RunToScore {
  readonly run: RunId;
  readonly taskId: TaskId;
  readonly against?: readonly RunId[];
}

type Scoring = (
  aim: PatternAim,
  runs: readonly RunToScore[],
) => Promise<readonly SignalledRun[]>;

interface MeasuredCheck {
  readonly replay: Replay | null;
  readonly reused: readonly ReusedOutcome[] | 'gone' | null;
  readonly seed: Replay | null;
  readonly outcome: ReplayOutcome | null;
  readonly baseline: Replay | null;
}

export class CheckEvaluations {
  constructor(
    private readonly replays: ReplayRepository,
    private readonly sets: ReplaySetRepository,
    private readonly signals: PatternSignalsPort,
    private readonly logger: LoggerPort,
  ) {}

  of(check: ReplayCheck): Promise<EvaluatedCheck> {
    return this.evaluated(check, (aim, runs) =>
      this.signalled(check, aim, runs),
    );
  }

  // As a stop reads it, while it holds the check and its replays: without scoring the runs of its pattern, which reads their journals on connections of its own. The scores decide only once both replays ended, and then there is nothing left to stop.
  toStop(check: ReplayCheck): Promise<EvaluatedCheck> {
    return this.evaluated(check, async () => []);
  }

  private async evaluated(
    check: ReplayCheck,
    scored: Scoring,
  ): Promise<EvaluatedCheck> {
    const { replay, reused, seed, outcome, baseline } =
      await this.measuredOf(check);
    const set = await this.sets.find(check.setId);
    const awaiting =
      check.awaitsBaseline && set !== null && !set.isAtGoneStation;

    const live = baseline?.outcome() ?? null;

    return {
      evaluation: evaluationOf(
        check,
        outcome,
        live,
        awaiting,
        await this.patternOf(check, outcome, live, scored),
      ),
      replay,
      outcome,
      baseline,
      baselineToUse: await this.baselineToUseOf(check, replay, set),
      set,
      reusedEvidence: check.reused
        ? {
            seed: seed !== null,
            reused: reused !== 'gone',
            own: check.replayId === null || replay !== null,
          }
        : null,
    };
  }

  // The replays it is evaluated from that a stop of it may stop: its own and its baseline.
  async stoppableOf(check: ReplayCheck): Promise<readonly ReplayId[]> {
    const { replay, baseline } = await this.measuredOf(check);
    const toUse = await this.baselineToUseOf(
      check,
      replay,
      await this.sets.find(check.setId),
    );

    return [replay, baseline, toUse].flatMap((each) =>
      each?.isStoppable ? [each.id] : [],
    );
  }

  private async baselineToUseOf(
    check: ReplayCheck,
    replay: Replay | null,
    set: ReplaySet | null,
  ): Promise<Replay | null> {
    if (replay || !set || !check.awaitsBaseline || !check.needsOwnBaseline) {
      return null;
    }

    return currentBaselineFor(
      set,
      await this.replays.ofSet(set.id),
      check.liveHashes.scoring,
      check.baselineRepeats,
    );
  }

  private async measuredOf(check: ReplayCheck): Promise<MeasuredCheck> {
    const replay = check.replayId
      ? await this.replays.find(check.replayId)
      : null;
    const reused = await this.reusedOf(check);
    const seed = check.seed ? await this.replays.find(check.seed) : null;
    const outcome = this.outcomeOf(check, replay, reused);
    const baseline = outcome
      ? (seed ?? (await this.ownBaselineOf(check, outcome)))
      : null;

    return { replay, reused, seed, outcome, baseline };
  }

  // The change's and the live config's runs of the pattern's tasks, each scored on the pattern's signal; the change's held to the live config's runs of the same task.
  private async patternOf(
    check: ReplayCheck,
    change: ReplayOutcome | null,
    live: ReplayOutcome | null,
    scored: Scoring,
  ): Promise<CheckPatternReading | null> {
    const { aim } = check;

    if (!aim) {
      return null;
    }

    return checkPatternReadingOf({
      aim,
      change: await scored(aim, checkPatternComparisonsOf(aim, change, live)),
      live: await scored(aim, checkPatternRunsOf(aim, live)),
      ended: replayEnded(change) && replayEnded(live),
      liveUnstarted: unstartedTasksOf(live),
    });
  }

  private async signalled(
    check: ReplayCheck,
    aim: PatternAim,
    ran: readonly RunToScore[],
  ): Promise<readonly SignalledRun[]> {
    if (ran.length === 0) {
      return [];
    }

    try {
      const scored = await this.signals.scored({
        workspaceId: check.workspaceId.value,
        teamId: check.teamId.value,
        code: aim.code,
        runs: ran.map((each) => ({
          runId: each.run.value,
          taskId: each.taskId.value,
          ...(each.against
            ? { against: each.against.map((run) => run.value) }
            : {}),
        })),
      });

      return ran.flatMap((each) => {
        const signal = scored.get(each.run.value);

        return signal === 'shown' || signal === 'clear'
          ? [{ taskId: each.taskId, shown: signal === 'shown' }]
          : [];
      });
    } catch (error) {
      this.logger.warn(
        { err: error, checkId: check.id.value },
        'The runs of a replay check could not be scored on its pattern; the check reads them as unmeasured',
      );
      return [];
    }
  }

  private outcomeOf(
    check: ReplayCheck,
    replay: Replay | null,
    reused: readonly ReusedOutcome[] | 'gone' | null,
  ): ReplayOutcome | null {
    if ((check.replayId && !replay) || reused === 'gone') {
      return null;
    }
    if (reused === null) {
      return replay?.outcome() ?? null;
    }

    return checkedOutcomeOf(replay?.outcome() ?? null, reused);
  }

  private async reusedOf(
    check: ReplayCheck,
  ): Promise<readonly ReusedOutcome[] | 'gone' | null> {
    if (!check.reused) {
      return null;
    }

    const parts: ReusedOutcome[] = [];

    for (const part of check.reused.parts) {
      const replay = await this.replays.find(part.replayId);

      if (!replay) {
        return 'gone';
      }

      parts.push({ outcome: replay.outcome(), runs: part.runs });
    }

    return parts;
  }

  private async ownBaselineOf(
    check: ReplayCheck,
    outcome: ReplayOutcome,
  ): Promise<Replay | null> {
    if (!check.needsOwnBaseline) {
      return null;
    }

    return baselineFor(
      check.baselinesAmong(await this.replays.ofSet(check.setId)),
      check.liveHashes.scoring,
      outcome.originals,
      check.baselineRepeats,
    );
  }
}
