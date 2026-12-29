import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type {
  TaskMessageSpan,
  TaskMessagesPort,
} from '@work/application/ports/task-messages.port';
import { taskNote } from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import { sql } from 'drizzle-orm';

interface CountRow extends Record<string, unknown> {
  readonly at: number;
  readonly messages: number;
}

@Injectable()
export class DrizzleTaskMessages implements TaskMessagesPort {
  constructor(private readonly context: DrizzleContext) {}

  async personMessagesIn(
    spans: readonly TaskMessageSpan[],
  ): Promise<readonly number[]> {
    if (spans.length === 0) {
      return [];
    }

    const list = (values: readonly string[]) =>
      sql.join(
        values.map((value) => sql`${value}`),
        sql`, `,
      );
    const rows = await this.context.db.execute<CountRow>(sql`
      select span.at::int as at, count(${taskNote.taskId})::int as messages
      from unnest(
        array[${list(spans.map((each) => each.taskId))}]::text[],
        array[${list(spans.map((each) => each.after.toISOString()))}]::timestamptz[],
        array[${list(spans.map((each) => each.before.toISOString()))}]::timestamptz[]
      ) with ordinality as span(task_id, after_at, before_at, at)
      left join ${taskNote}
        on ${taskNote.taskId} = span.task_id
        and ${taskNote.kind} = 'message'
        and ${taskNote.voice} = 'person'
        and ${taskNote.form} <> 'agent-talk'
        and ${taskNote.at} > span.after_at
        and ${taskNote.at} < span.before_at
      group by span.at
    `);
    const counts = new Map(rows.rows.map((row) => [row.at, row.messages]));

    return spans.map((_, at) => counts.get(at + 1) ?? 0);
  }
}
