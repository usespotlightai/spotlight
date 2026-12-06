import type { PatternSignalsPort } from '@replays/application/ports/pattern-signals.port';
import type {
  ReplayCheck,
  ReusedEvidence,
} from '@replays/domain/aggregates/replay-check.aggregate';
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import { baselineFor } from '@replays/domain/services/baseline';
import {
  type CheckPatternReading,
  checkPatternReadingOf,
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
import type { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import type { ReplayOutcome } from '@replays/domain/value-objects/replay-outcome.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

const IN_PROGRESS: readonly string[] = ['queued', 'running'];

export interface EvaluatedCheck {
  readonly evaluation: CheckEvaluation;
  readonly replay: Replay | null;
  readonly outcome: ReplayOutcome | null;
  readonly baseline: Replay | null;
  readonly set: ReplaySet | null;
  readonly reusedEvidence: ReusedEvidence | null;
}

export class CheckEvaluations {
  constructor(
    private readonly replays: ReplayRepository,
    private readonly sets: ReplaySetRepository,
    private readonly signals: PatternSignalsPort,
    private readonly logger: LoggerPort,
  ) {}

  async of(check: ReplayCheck): Promise<EvaluatedCheck> {
    const replay = check.replayId
      ? await this.replays.find(check.replayId)
      : null;
    const reused = await this.reusedOf(check);
    const set = await this.sets.find(check.setId);
    const seed = check.seed ? await this.replays.find(check.seed) : null;
    const outcome = this.outcomeOf(check, replay, reused);
    const baseline = outcome
      ? (seed ?? (await this.ownBaselineOf(check, outcome)))
      : null;
    const awaiting =
      check.awaitsBaseline && set !== null && !set.isAtGoneStation;

    const live = baseline?.outcome() ?? null;

    return {
      evaluation: evaluationOf(
        check,
        outcome,
        live,
        awaiting,
        await this.patternOf(check, outcome, live),
      ),
      replay,
      outcome,
      baseline,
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

  // The change's and the live config's runs of the pattern's tasks, each scored on the pattern's signal.
  private async patternOf(
    check: ReplayCheck,
    change: ReplayOutcome | null,
    live: ReplayOutcome | null,
  ): Promise<CheckPatternReading | null> {
    const { aim } = check;

    if (!aim) {
      return null;
    }

    const ended = (outcome: ReplayOutcome | null) =>
      outcome !== null && !IN_PROGRESS.includes(outcome.current);

    return checkPatternReadingOf({
      aim,
      change: await this.signalled(check, aim, change),
      live: await this.signalled(check, aim, live),
      ended: ended(change) && ended(live),
    });
  }

  private async signalled(
    check: ReplayCheck,
    aim: PatternAim,
    outcome: ReplayOutcome | null,
  ): Promise<readonly SignalledRun[]> {
    // A run that took no step, as when its harness refused to start, tells nothing of the pattern.
    const ran = (outcome?.entries ?? []).flatMap((each) =>
      each.hasEnded &&
      each.run !== null &&
      aim.isPatternTask(each.taskId) &&
      (each.measures?.steps ?? 0) > 0
        ? [{ run: each.run, taskId: each.taskId }]
        : [],
    );

    // A claim is marked only by a search's judge, so a check cannot read it.
    if (ran.length === 0 || aim.claim !== null) {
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
      await this.replays.ofSet(check.setId),
      check.liveHashes.scoring,
      outcome.originals,
      check.baselineRepeats,
    );
  }
}
