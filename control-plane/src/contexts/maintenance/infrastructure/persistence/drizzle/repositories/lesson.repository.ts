import { Lesson } from '@maintenance/domain/aggregates/lesson.aggregate';
import { LessonVersionConflictError } from '@maintenance/domain/exceptions/lesson-version-conflict.error';
import type { LessonRepository } from '@maintenance/domain/repositories/lesson.repository';
import { LessonId } from '@maintenance/domain/value-objects/lesson-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import {
  lesson as lessonTable,
  type LessonEvidenceColumn,
} from '@maintenance/infrastructure/persistence/drizzle/schemas/maintenance.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { firstOf } from '@shared-kernel/domain/item-at';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, asc, eq, isNull, or, type SQL } from 'drizzle-orm';

type Row = typeof lessonTable.$inferSelect;

const lessonOf = (row: Row): Lesson =>
  Lesson.rehydrate({
    id: LessonId.of(row.id),
    workspaceId: WorkspaceId.of(row.workspaceId),
    teamId: TeamId.of(row.teamId),
    lineId: LineId.of(row.lineId),
    stationId: row.stationId === null ? null : StationId.of(row.stationId),
    scope: row.scope,
    kind: row.kind,
    failureMode: row.failureMode,
    component: row.component,
    cue: row.cue,
    patternId: row.patternId === null ? null : PatternId.of(row.patternId),
    change: row.change,
    evidence: row.evidence.map((each) => ({ ...each, at: new Date(each.at) })),
    supersededBy:
      row.supersededBy === null ? null : LessonId.of(row.supersededBy),
    widenings: row.widenings.map((each) => ({
      ...each,
      at: new Date(each.at),
      confirmedBy: each.confirmedBy.map((id) => LessonId.of(id)),
    })),
    createdAt: row.createdAt,
    version: row.version,
  });

const rowOf = (lesson: Lesson): Omit<Row, 'version'> => {
  const evidence: LessonEvidenceColumn[] = lesson.evidence.map((each) => ({
    ...each,
    at: each.at.toISOString(),
  }));

  return {
    id: lesson.id.value,
    workspaceId: lesson.workspaceId.value,
    teamId: lesson.teamId.value,
    lineId: lesson.lineId.value,
    stationId: lesson.stationId?.value ?? null,
    scope: lesson.scope,
    kind: lesson.kind,
    failureMode: lesson.failureMode,
    component: lesson.component,
    cue: lesson.cue,
    lesson: lesson.lesson,
    patternId: lesson.patternId?.value ?? null,
    candidateId: lesson.change?.candidateId ?? null,
    change: lesson.change,
    evidence,
    verdict: lesson.verdict,
    confidence: lesson.confidence,
    supersededBy: lesson.supersededBy?.value ?? null,
    widenings: lesson.widenings.map((each) => ({
      ...each,
      at: each.at.toISOString(),
      confirmedBy: each.confirmedBy.map((id) => id.value),
    })),
    createdAt: lesson.createdAt,
  };
};

@Injectable()
export class DrizzleLessonRepository implements LessonRepository {
  constructor(private readonly context: DrizzleContext) {}

  private async where(condition: SQL | undefined): Promise<readonly Lesson[]> {
    const rows = await this.context.db
      .select()
      .from(lessonTable)
      .where(condition)
      .orderBy(asc(lessonTable.createdAt), asc(lessonTable.id));

    return rows.map(lessonOf);
  }

  async find(id: LessonId): Promise<Lesson | null> {
    return firstOf(await this.where(eq(lessonTable.id, id.value))) ?? null;
  }

  async ofChange(
    patternId: PatternId,
    candidateId: string | null,
  ): Promise<Lesson | null> {
    return (
      firstOf(
        await this.where(
          and(
            eq(lessonTable.patternId, patternId.value),
            candidateId === null
              ? isNull(lessonTable.candidateId)
              : eq(lessonTable.candidateId, candidateId),
          ),
        ),
      ) ?? null
    );
  }

  ofPattern(patternId: PatternId): Promise<readonly Lesson[]> {
    return this.where(eq(lessonTable.patternId, patternId.value));
  }

  sameKeyAs(lesson: Lesson): Promise<readonly Lesson[]> {
    const scopedTo = (): SQL | undefined => {
      switch (lesson.scope) {
        case 'workspace':
          return undefined;
        case 'team':
          return eq(lessonTable.teamId, lesson.teamId.value);
        case 'line':
          return eq(lessonTable.lineId, lesson.lineId.value);
        case 'station':
          return lesson.stationId
            ? eq(lessonTable.stationId, lesson.stationId.value)
            : isNull(lessonTable.stationId);
      }
    };

    return this.where(
      and(
        eq(lessonTable.workspaceId, lesson.workspaceId.value),
        eq(lessonTable.scope, lesson.scope),
        scopedTo(),
        eq(lessonTable.failureMode, lesson.failureMode),
        lesson.component === null
          ? isNull(lessonTable.component)
          : eq(lessonTable.component, lesson.component),
        eq(lessonTable.cue, lesson.cue),
      ),
    );
  }

  forTeam(
    workspaceId: WorkspaceId,
    teamId: TeamId,
  ): Promise<readonly Lesson[]> {
    return this.where(
      and(
        eq(lessonTable.workspaceId, workspaceId.value),
        or(
          eq(lessonTable.teamId, teamId.value),
          eq(lessonTable.scope, 'workspace'),
        ),
      ),
    );
  }

  ofTeamAt(
    teamId: TeamId,
    at: { lineId: LineId | null; stationId: StationId | null },
  ): Promise<readonly Lesson[]> {
    return this.where(
      and(
        eq(lessonTable.teamId, teamId.value),
        at.lineId ? eq(lessonTable.lineId, at.lineId.value) : undefined,
        at.stationId
          ? eq(lessonTable.stationId, at.stationId.value)
          : undefined,
      ),
    );
  }

  ofTeam(teamId: TeamId): Promise<readonly Lesson[]> {
    return this.where(eq(lessonTable.teamId, teamId.value));
  }

  ofWorkspace(workspaceId: WorkspaceId): Promise<readonly Lesson[]> {
    return this.where(eq(lessonTable.workspaceId, workspaceId.value));
  }

  alikeIn(lesson: Lesson): Promise<readonly Lesson[]> {
    return this.where(
      and(
        eq(lessonTable.workspaceId, lesson.workspaceId.value),
        eq(lessonTable.kind, lesson.kind),
        eq(lessonTable.failureMode, lesson.failureMode),
        lesson.component === null
          ? isNull(lessonTable.component)
          : eq(lessonTable.component, lesson.component),
      ),
    );
  }

  // A lesson another delivery added first conflicts, so the delivery reads it again.
  async add(lesson: Lesson): Promise<void> {
    const added = await this.context.db
      .insert(lessonTable)
      .values({ ...rowOf(lesson), version: lesson.version })
      .onConflictDoNothing()
      .returning({ id: lessonTable.id });

    if (added.length === 0) {
      throw new LessonVersionConflictError();
    }
  }

  async save(lesson: Lesson): Promise<void> {
    const written = await this.context.db
      .update(lessonTable)
      .set({ ...rowOf(lesson), version: lesson.version + 1 })
      .where(
        and(
          eq(lessonTable.id, lesson.id.value),
          eq(lessonTable.version, lesson.version),
        ),
      )
      .returning({ id: lessonTable.id });

    if (written.length === 0) {
      throw new LessonVersionConflictError();
    }
  }

  async remove(lesson: Lesson): Promise<void> {
    const gone = await this.context.db
      .delete(lessonTable)
      .where(
        and(
          eq(lessonTable.id, lesson.id.value),
          eq(lessonTable.version, lesson.version),
        ),
      )
      .returning({ id: lessonTable.id });

    if (gone.length === 0) {
      throw new LessonVersionConflictError();
    }
  }
}
