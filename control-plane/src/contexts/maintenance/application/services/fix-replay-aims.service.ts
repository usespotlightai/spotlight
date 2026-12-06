import type { WorkPort } from '@maintenance/application/ports/work.port';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import {
  fixingTaskAt,
  fixReplayAimOf,
} from '@maintenance/domain/services/fix-replay-aim';
import type { SearchEvidence } from '@maintenance/domain/services/search-evidence';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export type FixReplayAim =
  | { readonly kind: 'found'; readonly evidence: SearchEvidence }
  | { readonly kind: 'unknown' | 'not-replayable' };

const numberOf = (url: string): number | null => {
  try {
    return PullRequestUrl.of(url).number;
  } catch {
    return null;
  }
};

// The pattern a person's own fix is for, so that replays aim at the pattern's tasks and per-run signal as an agent's candidate does.
export class FixReplayAims {
  constructor(
    private readonly patterns: PatternRepository,
    private readonly corrections: CorrectionRepository,
    private readonly work: WorkPort,
    private readonly clock: ClockPort,
  ) {}

  // A pattern of the team, by its id: unknown when the team has none of that id.
  async ofPattern(input: {
    readonly workspaceId: WorkspaceId;
    readonly teamId: TeamId;
    readonly patternId: PatternId;
  }): Promise<FixReplayAim> {
    const pattern = await this.patterns.find(input.patternId);

    if (
      !pattern?.workspaceId.equals(input.workspaceId) ||
      !pattern.teamId.equals(input.teamId)
    ) {
      return { kind: 'unknown' };
    }

    const evidence = await this.aimOf(pattern);

    return evidence ? { kind: 'found', evidence } : { kind: 'not-replayable' };
  }

  // The one pattern whose maintenance task opened the pull request of this number, at this station.
  async ofPullRequest(input: {
    readonly workspaceId: WorkspaceId;
    readonly lineId: LineId;
    readonly stationId: StationId;
    readonly pullRequest: number;
  }): Promise<SearchEvidence | null> {
    const opened: Pattern[] = [];

    for (const pattern of await this.patterns.ofLine(input.lineId)) {
      const taskId = pattern.workspaceId.equals(input.workspaceId)
        ? fixingTaskAt(pattern, input.stationId)
        : null;
      const task = taskId && (await this.work.task(taskId));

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

  private async aimOf(pattern: Pattern): Promise<SearchEvidence | null> {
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

    return fixReplayAimOf(pattern, this.clock.now(), corrected);
  }
}
