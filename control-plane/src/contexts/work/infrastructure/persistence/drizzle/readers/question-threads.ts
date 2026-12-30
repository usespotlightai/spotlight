import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { TaskQuestion } from '@work/domain/value-objects/task-question.vo';
import { chat } from '@work/infrastructure/persistence/drizzle/schemas/chat.schema';
import { and, asc, eq, inArray } from 'drizzle-orm';

interface AskedNote {
  readonly taskId: string;
  readonly position: number;
  // The agent that had the question before people did.
  readonly askedFirst: string | null;
}

interface QuestionThread {
  readonly chatId: string;
  readonly agentId: string;
}

/** Names the question of a note, as its thread does. */
export const questionOf = ({
  taskId,
  position,
}: Omit<AskedNote, 'askedFirst'>): string =>
  TaskQuestion.of(TaskId.of(taskId), NotePosition.of(position)).reference;

/** The latest thread of each question, by its name. A second try has a thread of its own. */
export const questionThreadsFor = async (
  db: DrizzleDatabase,
  notes: readonly AskedNote[],
): Promise<ReadonlyMap<string, QuestionThread>> => {
  // Most notes ask no agent.
  const asked = notes.filter(({ askedFirst }) => nonEmpty(askedFirst));

  if (asked.length === 0) {
    return new Map();
  }

  const rows = await db
    .select({ id: chat.id, agentId: chat.agentId, question: chat.question })
    .from(chat)
    .where(
      and(
        eq(chat.scope, 'thread'),
        inArray(chat.agentId, [
          ...new Set(asked.flatMap(({ askedFirst }) => askedFirst ?? [])),
        ]),
        inArray(chat.question, asked.map(questionOf)),
      ),
    )
    .orderBy(asc(chat.createdAt), asc(chat.id));

  return new Map(
    rows.flatMap(({ id, agentId, question }) =>
      nonEmpty(agentId) && nonEmpty(question)
        ? [[question, { chatId: id, agentId }] as const]
        : [],
    ),
  );
};
