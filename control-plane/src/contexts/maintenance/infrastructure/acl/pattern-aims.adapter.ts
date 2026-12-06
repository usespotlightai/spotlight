import type { FixReplayAims } from '@maintenance/application/services/fix-replay-aims.service';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { searchedPatternOf } from '@maintenance/infrastructure/acl/searched-pattern';
import type {
  PatternAimFound,
  PatternAimsPort,
} from '@replays/application/ports/pattern-aims.port';
import type { SearchedPattern } from '@replays/application/ports/station-search-requests.port';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class PatternAims implements PatternAimsPort {
  constructor(private readonly aims: FixReplayAims) {}

  async ofPattern(input: {
    readonly workspaceId: string;
    readonly teamId: string;
    readonly patternId: string;
  }): Promise<PatternAimFound> {
    const found = await this.aims.ofPattern({
      workspaceId: WorkspaceId.of(input.workspaceId),
      teamId: TeamId.of(input.teamId),
      patternId: PatternId.of(input.patternId),
    });

    return found.kind === 'found'
      ? { kind: 'found', pattern: searchedPatternOf(found.evidence) }
      : { kind: found.kind };
  }

  async ofPullRequest(input: {
    readonly workspaceId: string;
    readonly lineId: string;
    readonly stationId: string;
    readonly pullRequest: number;
  }): Promise<SearchedPattern | null> {
    const evidence = await this.aims.ofPullRequest({
      workspaceId: WorkspaceId.of(input.workspaceId),
      lineId: LineId.of(input.lineId),
      stationId: StationId.of(input.stationId),
      pullRequest: input.pullRequest,
    });

    return evidence && searchedPatternOf(evidence);
  }
}
