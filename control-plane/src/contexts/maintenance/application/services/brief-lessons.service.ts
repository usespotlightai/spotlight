import type { VisibleLesson } from '@maintenance/domain/aggregates/lesson.aggregate';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import type { LessonRepository } from '@maintenance/domain/repositories/lesson.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import {
  componentsOfModes,
  failureModeOf,
} from '@maintenance/domain/services/lesson-rules';
import { lessonsForBrief } from '@maintenance/domain/services/lesson-selection';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

/** The lessons a station search's brief and a maintenance brief read: up to five, by station and failure mode, from proposer-visible evidence only. */
export class BriefLessons {
  constructor(
    private readonly lessons: LessonRepository,
    private readonly patterns: PatternRepository,
    private readonly clock: ClockPort,
  ) {}

  async forSearch(input: {
    workspaceId: WorkspaceId;
    teamId: TeamId;
    lineId: LineId;
    stationId: StationId;
    patternIds: readonly PatternId[];
  }): Promise<readonly VisibleLesson[]> {
    const asked = await Promise.all(
      input.patternIds.map((each) => this.patterns.find(each)),
    );

    return this.forPatterns(
      input,
      input.stationId,
      asked.filter((each): each is Pattern => each !== null),
    );
  }

  forPattern(
    pattern: Pattern,
    stationId: StationId | null,
  ): Promise<readonly VisibleLesson[]> {
    return this.forPatterns(pattern, stationId, [pattern]);
  }

  private async forPatterns(
    place: { workspaceId: WorkspaceId; teamId: TeamId; lineId: LineId },
    stationId: StationId | null,
    patterns: readonly Pattern[],
  ): Promise<readonly VisibleLesson[]> {
    const failureModes = patterns.map(failureModeOf);

    return lessonsForBrief(
      await this.lessons.forTeam(place.workspaceId, place.teamId),
      {
        teamId: place.teamId,
        lineId: place.lineId,
        stationId,
        failureModes,
        components: componentsOfModes(failureModes),
      },
      this.clock.now(),
    );
  }
}
