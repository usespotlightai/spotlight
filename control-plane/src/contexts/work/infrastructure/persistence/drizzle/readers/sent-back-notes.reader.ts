import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { SentBackNotesPort } from '@work/application/ports/sent-back-notes.port';
import type { SentBackBy } from '@work/application/ports/sent-back-runs.port';
import { taskNote } from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import { and, eq, isNull, lte, ne, type SQL } from 'drizzle-orm';

@Injectable()
export class DrizzleSentBackNotes implements SentBackNotesPort {
  constructor(private readonly context: DrizzleContext) {}

  sentByMessage({ taskId, stationId, by, at }: SentBackBy): Promise<boolean> {
    return this.found(
      and(
        eq(taskNote.taskId, taskId.value),
        eq(taskNote.stationId, stationId.value),
        eq(taskNote.voice, 'person'),
        eq(taskNote.authorId, by.value),
        eq(taskNote.at, at),
        eq(taskNote.kind, 'message'),
        ne(taskNote.form, 'agent-talk'),
        isNull(taskNote.anchor),
        isNull(taskNote.move),
      ),
    );
  }

  leftANote(taskId: TaskId, run: RunId, before: Date): Promise<boolean> {
    return this.found(
      and(
        eq(taskNote.taskId, taskId.value),
        eq(taskNote.runId, run.value),
        lte(taskNote.at, before),
      ),
    );
  }

  private async found(which: SQL | undefined): Promise<boolean> {
    const rows = await this.context.db
      .select({ position: taskNote.position })
      .from(taskNote)
      .where(which)
      .limit(1);

    return rows.length > 0;
  }
}
