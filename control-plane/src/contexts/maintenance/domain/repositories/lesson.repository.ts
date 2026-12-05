import type { Lesson } from '@maintenance/domain/aggregates/lesson.aggregate';
import type { LessonId } from '@maintenance/domain/value-objects/lesson-id.vo';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const LESSONS = Symbol('LESSONS');

export interface LessonRepository {
  find(id: LessonId): Promise<Lesson | null>;
  // The lesson of a pattern about one candidate's change, or about the pattern itself when candidateId is null.
  ofChange(
    patternId: PatternId,
    candidateId: string | null,
  ): Promise<Lesson | null>;
  ofPattern(patternId: PatternId): Promise<readonly Lesson[]>;
  // Lessons with the same scope, failure mode, component and cue, superseded ones included.
  sameKeyAs(lesson: Lesson): Promise<readonly Lesson[]>;
  // Lessons of the team, and the workspace-wide ones of its workspace.
  forTeam(workspaceId: WorkspaceId, teamId: TeamId): Promise<readonly Lesson[]>;
  ofTeam(teamId: TeamId): Promise<readonly Lesson[]>;
  // The team's lessons of one line or one station, when either is given.
  ofTeamAt(
    teamId: TeamId,
    at: { lineId: LineId | null; stationId: StationId | null },
  ): Promise<readonly Lesson[]>;
  ofWorkspace(workspaceId: WorkspaceId): Promise<readonly Lesson[]>;
  // The workspace's lessons of the lesson's kind, failure mode and component: the only ones that can teach the same.
  alikeIn(lesson: Lesson): Promise<readonly Lesson[]>;
  add(lesson: Lesson): Promise<void>;
  save(lesson: Lesson): Promise<void>;
  remove(lesson: Lesson): Promise<void>;
}
