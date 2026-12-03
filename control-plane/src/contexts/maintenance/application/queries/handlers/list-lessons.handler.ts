import type { LessonDto } from '@maintenance/application/dto/maintenance.dto';
import type { ListLessonsQuery } from '@maintenance/application/queries/list-lessons.query';
import type { MaintenanceAccess } from '@maintenance/application/services/maintenance-access.service';
import type { Lesson } from '@maintenance/domain/aggregates/lesson.aggregate';
import type { LessonRepository } from '@maintenance/domain/repositories/lesson.repository';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

const lessonDtoOf = (lesson: Lesson): LessonDto => ({
  id: lesson.id.value,
  scope: lesson.scope,
  kind: lesson.kind,
  lineId: lesson.lineId.value,
  stationId: lesson.stationId?.value ?? null,
  patternId: lesson.patternId?.value ?? null,
  failureMode: lesson.failureMode,
  component: lesson.component,
  cue: lesson.cue,
  lesson: lesson.lesson,
  change: lesson.change && {
    candidateId: lesson.change.candidateId,
    hypothesis: lesson.change.hypothesis,
    diff: lesson.change.diff,
  },
  evidence: lesson.evidence.map((each) => ({
    source: each.source,
    ref: each.ref,
    at: each.at.toISOString(),
    proposerVisible: each.proposerVisible,
    finding: each.finding,
    note: each.note,
  })),
  verdict: lesson.verdict,
  confidence: lesson.confidence,
  supersededBy: lesson.supersededBy?.value ?? null,
  lastEvidenceAt: lesson.lastEvidenceAt.toISOString(),
});

// Every lesson of the team, superseded ones too, newest evidence first; a person sees all evidence, gate results included.
export class ListLessonsHandler implements QueryHandlerPort<
  ListLessonsQuery,
  LessonDto[]
> {
  constructor(
    private readonly access: MaintenanceAccess,
    private readonly lessons: LessonRepository,
  ) {}

  async execute(query: ListLessonsQuery): Promise<LessonDto[]> {
    try {
      const teamId = TeamId.of(query.teamId);
      await this.access.forTeam(teamId, UserId.of(query.viewerId));

      return [
        ...(await this.lessons.ofTeamAt(teamId, {
          lineId: query.lineId === null ? null : LineId.of(query.lineId),
          stationId:
            query.stationId === null ? null : StationId.of(query.stationId),
        })),
      ]
        .sort(
          (one, other) =>
            other.lastEvidenceAt.getTime() - one.lastEvidenceAt.getTime(),
        )
        .map(lessonDtoOf);
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
