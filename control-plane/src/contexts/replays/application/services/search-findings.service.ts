import type { TrialableRunsPort } from '@replays/application/ports/trialable-runs.port';
import {
  ReflectionNoticeWording,
  UnreflectedStallWording,
} from '@replays/application/rendering/reflection-notice';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import {
  type ReflectionNotice,
  reflectionNotice,
} from '@replays/domain/services/reflection-notice';
import { firstOf } from '@shared-kernel/domain/item-at';

export class SearchFindings {
  constructor(private readonly trialableRuns: TrialableRunsPort) {}

  async findingsOf(search: Search): Promise<readonly string[]> {
    const notice = this.newestNoticeOf(search);

    if (notice) {
      return ReflectionNoticeWording.pointsOf(
        notice,
        await this.titlesOf(search, notice),
      );
    }

    return search.stopReason === 'stalled'
      ? UnreflectedStallWording.points
      : [];
  }

  async stallFixesOf(search: Search): Promise<readonly string[]> {
    if (search.stopReason !== 'stalled') {
      return [];
    }

    const last = firstOf([...search.iterations].reverse());
    const notice = last?.reflects ? reflectionNotice(last, false) : null;

    return notice?.endedSearch && notice.fixes.length > 0
      ? ReflectionNoticeWording.fixesOf(
          notice,
          await this.titlesOf(search, notice),
        )
      : [];
  }

  private newestNoticeOf(search: Search): ReflectionNotice | null {
    for (const [after, each] of [...search.iterations].reverse().entries()) {
      const notice = each.reflects ? reflectionNotice(each, after > 0) : null;

      if (notice) {
        return notice;
      }
    }

    return null;
  }

  private async titlesOf(
    search: Search,
    notice: ReflectionNotice,
  ): Promise<ReadonlyMap<string, string | null>> {
    return new Map(
      (
        await this.trialableRuns.runSummaries(
          search.workspaceId,
          notice.fixes.map((each) => each.originalRunId),
        )
      ).map((each) => [each.runId.value, each.title] as const),
    );
  }
}
