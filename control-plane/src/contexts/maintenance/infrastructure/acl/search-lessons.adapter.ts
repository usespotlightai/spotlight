import type { BriefLessons } from '@maintenance/application/services/brief-lessons.service';
import { patternIdsOfAsks } from '@maintenance/infrastructure/acl/search-outcomes.adapter';
import type {
  SearchLesson,
  SearchLessonsFor,
  SearchLessonsPort,
} from '@replays/application/ports/search-lessons.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class SearchLessons implements SearchLessonsPort {
  constructor(
    private readonly lessons: BriefLessons,
    private readonly logger: LoggerPort,
  ) {}

  async forSearch(search: SearchLessonsFor): Promise<readonly SearchLesson[]> {
    try {
      const read = await this.lessons.forSearch({
        workspaceId: WorkspaceId.of(search.workspaceId),
        teamId: TeamId.of(search.teamId),
        lineId: LineId.of(search.lineId),
        stationId: StationId.of(search.stationId),
        patternIds: patternIdsOfAsks(search.asks),
      });

      return read.map((each) => ({
        cue: each.cue,
        lesson: each.text,
        verdict: each.verdict,
        confidence: each.confidence,
        notes: each.notes,
      }));
    } catch (error) {
      this.logger.warn(
        { err: error, stationId: search.stationId },
        'Briefing a station search without its lessons',
      );
      return [];
    }
  }
}
