import type { WorkPort } from '@maintenance/application/ports/work.port';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { searchEvidenceOf } from '@maintenance/domain/services/search-evidence';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { searchedPatternOf } from '@maintenance/infrastructure/acl/searched-pattern';
import type {
  PatternAimFound,
  PatternAimsPort,
} from '@replays/application/ports/pattern-aims.port';
import type { SearchedPattern } from '@replays/application/ports/station-search-requests.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

// A maintenance task is still fixing the pattern while it is filed or being fixed.
const FIXING: readonly Pattern['state'][] = ['filed', 'fixing'];

const numberOf = (url: string): number | null => {
  try {
    return PullRequestUrl.of(url).number;
  } catch {
    return null;
  }
};

export class PatternAims implements PatternAimsPort {
  constructor(
    private readonly patterns: PatternRepository,
    private readonly corrections: CorrectionRepository,
    private readonly work: WorkPort,
    private readonly clock: ClockPort,
  ) {}

  async ofPattern(input: {
    readonly workspaceId: string;
    readonly teamId: string;
    readonly patternId: string;
  }): Promise<PatternAimFound> {
    const pattern = await this.patterns.find(PatternId.of(input.patternId));

    if (
      pattern?.workspaceId.value !== input.workspaceId ||
      pattern.teamId.value !== input.teamId
    ) {
      return { kind: 'unknown' };
    }

    const aim = await this.aimOf(pattern);

    return aim ? { kind: 'found', pattern: aim } : { kind: 'not-replayable' };
  }

  async ofPullRequest(input: {
    readonly workspaceId: string;
    readonly lineId: string;
    readonly stationId: string;
    readonly pullRequest: number;
  }): Promise<SearchedPattern | null> {
    const station = StationId.of(input.stationId);
    const fixing = (await this.patterns.ofLine(LineId.of(input.lineId))).filter(
      (each) =>
        each.workspaceId.value === input.workspaceId &&
        FIXING.includes(each.state) &&
        each.route?.kind === 'task' &&
        each.searchedStation.equals(station),
    );
    const opened: Pattern[] = [];

    for (const pattern of fixing) {
      const route = pattern.route;
      const task =
        route?.kind === 'task' ? await this.work.task(route.taskId) : null;

      if (
        task?.pullRequests.some(
          (each) => numberOf(each.url) === input.pullRequest,
        )
      ) {
        opened.push(pattern);
      }
    }

    // Two patterns whose tasks opened pull requests of the same number in different repositories: the check cannot tell which it is for.
    return opened.length === 1 ? this.aimOf(opened[0]) : null;
  }

  private async aimOf(pattern: Pattern): Promise<SearchedPattern | null> {
    const corrected =
      pattern.source === 'corrections'
        ? (
            await this.corrections.find(
              pattern.members.map((each) => each.correctionId),
            )
          )
            .filter((each) => each.faultsItsRun)
            .map((each) => ({ runId: each.runId, taskId: each.taskId }))
        : [];
    const evidence = searchEvidenceOf(pattern, this.clock.now(), corrected);

    return evidence && evidence.proof !== 'canary'
      ? searchedPatternOf(evidence)
      : null;
  }
}
