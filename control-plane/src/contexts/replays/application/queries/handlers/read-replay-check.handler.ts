import type {
  CheckSideDto,
  ReplayCheckDto,
} from '@replays/application/dto/replay-checks.dto';
import type { TrialableRunsPort } from '@replays/application/ports/trialable-runs.port';
import type { ReadReplayCheckQuery } from '@replays/application/queries/read-replay-check.query';
import {
  gainView,
  intervalView,
  moneyView,
  usageChangeView,
  usageView,
} from '@replays/application/queries/views/replay-views';
import { checkPatternReasonOf } from '@replays/application/rendering/check-pattern.text';
import { stopNoteOf } from '@replays/application/rendering/check-stop.text';
import { taskRowsOf } from '@replays/application/rendering/task-rows';
import type { CheckEvaluations } from '@replays/application/services/check-evaluations.service';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { UnknownReplayCheckError } from '@replays/domain/exceptions/unknown-replay-check.error';
import type { ReplayCheckRepository } from '@replays/domain/repositories/replay-check.repository';
import { progressOf } from '@replays/domain/services/replay-progress';
import type { ReplayTotals } from '@replays/domain/services/replay-results';
import { ReplayCheckId } from '@replays/domain/value-objects/replay-check-id.vo';
import type { ReplayState } from '@replays/domain/value-objects/replay-state';
import type { ReplayStopCause } from '@replays/domain/value-objects/replay-stop-cause';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';

const sideOf = (
  state: ReplayState | null,
  replay: Replay | null,
  totals: ReplayTotals | null,
  unstartedBecause: ReplayStopCause | null = null,
): CheckSideDto => ({
  state,
  entries: totals?.entries ?? 0,
  scored: totals?.scored ?? 0,
  succeeded: totals?.succeeded ?? null,
  successRate: totals?.successRate ?? null,
  interval: intervalView(totals?.interval ?? null),
  tasksScored: totals?.tasksScored ?? 0,
  spent: totals ? moneyView(totals.spent) : null,
  stoppedBecause: replay?.stoppedBecause ?? unstartedBecause,
  usage: totals && usageView(totals.usage),
  progress: replay && progressOf([replay]),
  skippedHooks:
    replay?.skippedHooks.map(({ hook, because }) => ({ hook, because })) ?? [],
});

export class ReadReplayCheckHandler implements QueryHandlerPort<
  ReadReplayCheckQuery,
  ReplayCheckDto
> {
  constructor(
    private readonly access: ReplaysAccess,
    private readonly trialableRuns: TrialableRunsPort,
    private readonly checks: ReplayCheckRepository,
    private readonly evaluations: CheckEvaluations,
  ) {}

  async execute(query: ReadReplayCheckQuery): Promise<ReplayCheckDto> {
    try {
      const access = await this.access.forTeam(query.teamId, query.principal);
      const check = await this.checks.find(ReplayCheckId.of(query.checkId));

      if (!check || !access.sees(check.station)) {
        throw new UnknownReplayCheckError(query.checkId);
      }

      const { evaluation, replay, outcome, baseline } =
        await this.evaluations.of(check);
      const titles = new Map(
        (
          await this.trialableRuns.runSummaries(
            check.workspaceId,
            outcome?.originals ?? [],
          )
        ).map((each) => [each.runId.value, each.title]),
      );

      return {
        id: check.id.value,
        teamId: check.teamId.value,
        lineId: check.station.lineId.value,
        stationId: check.station.stationId.value,
        stationKey: check.stationKey,
        setId: check.setId.value,
        candidateId: check.candidateId.value,
        replayId: check.replayId?.value ?? null,
        reusedReplayIds:
          check.reused?.parts.map((each) => each.replayId.value) ?? [],
        baselineReplayId: baseline?.id.value ?? null,
        attempt: check.attempt,
        reference: {
          commit: check.ref.commit,
          pullRequest: check.ref.pullRequest,
        },
        liveFingerprint: check.liveFingerprint.value,
        candidateFingerprint: check.candidateFingerprint.value,
        scoringPinnedToLive: [...check.scoringPinnedToLive],
        threshold: {
          maxRegressions: check.maxRegressions,
          minGain: check.threshold.minGain,
          ceiling: moneyView(check.threshold.ceiling),
          unpricedRun: outcome
            ? moneyView(check.candidateUnpricedRunIn(outcome.entries.length))
            : null,
        },
        repeats: check.repeats,
        gain: gainView(evaluation.gain),
        result: evaluation.result,
        undecidedBecause: evaluation.because,
        failedBecause: evaluation.failedBecause,
        pattern: evaluation.pattern && {
          shows: evaluation.pattern.shows,
          tasks: evaluation.pattern.tasks,
          live: { ...evaluation.pattern.live },
          change: { ...evaluation.pattern.change },
          verdict: evaluation.pattern.verdict,
          reason: checkPatternReasonOf(evaluation.pattern),
        },
        taskCount: evaluation.entries,
        compared: evaluation.compared,
        candidate: sideOf(
          outcome?.current ?? null,
          replay,
          evaluation.candidate,
          check.wasSuperseded && (!replay || check.wasReplacedAfter(replay))
            ? 'superseded'
            : null,
        ),
        baseline: sideOf(
          baseline?.current ?? null,
          baseline,
          evaluation.baseline,
        ),
        usageChange:
          evaluation.usageChange && usageChangeView(evaluation.usageChange),
        tasks: outcome ? taskRowsOf(evaluation.tasks, titles) : [],
        stoppedAt: check.stoppedAt?.toISOString() ?? null,
        stopNote: stopNoteOf(check.leftBaselineRunning(baseline)),
        createdAt: check.createdAt.toISOString(),
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
