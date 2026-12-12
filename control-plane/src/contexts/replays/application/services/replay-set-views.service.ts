import type { ReplaySetViewDto } from '@replays/application/dto/replay-set-view.dto';
import type { TrialableRunsPort } from '@replays/application/ports/trialable-runs.port';
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';

export class ReplaySetViews {
  constructor(
    private readonly trialableRuns: Pick<TrialableRunsPort, 'runSummaries'>,
  ) {}

  async of(set: ReplaySet): Promise<ReplaySetViewDto> {
    const summaries = await this.trialableRuns.runSummaries(
      set.workspaceId,
      set.runs,
    );
    const titles = new Map(
      summaries.map((each) => [each.runId.value, each.title]),
    );

    return {
      setId: set.id.value,
      stationId: set.station.stationId.value,
      entries: [...set.entries]
        .sort((one, other) => other.endedAt.getTime() - one.endedAt.getTime())
        .map((each) => ({
          runId: each.runId.value,
          taskId: each.taskId.value,
          title: titles.get(each.runId.value) ?? null,
          endedAt: each.endedAt.toISOString(),
          addedAt: each.addedAt.toISOString(),
        })),
      dropped: set.dropped.map((each) => ({
        runId: each.runId.value,
        droppedAt: each.at.toISOString(),
      })),
      stationGone: set.isAtGoneStation,
      refreshRetryAt: set.failedRefreshes?.retryAt.toISOString() ?? null,
    };
  }
}
