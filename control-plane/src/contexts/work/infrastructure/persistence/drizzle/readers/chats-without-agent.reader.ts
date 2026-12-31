import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type {
  ChatsWithoutAgent,
  ChatsWithoutAgentPort,
} from '@work/application/ports/chats-without-agent.port';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { artifact } from '@work/infrastructure/persistence/drizzle/schemas/artifact.schema';
import {
  chat,
  chatMessage,
} from '@work/infrastructure/persistence/drizzle/schemas/chat.schema';
import {
  task,
  taskHold,
} from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import { and, asc, eq, gt, inArray, isNotNull, isNull, sql } from 'drizzle-orm';

@Injectable()
export class DrizzleChatsWithoutAgent implements ChatsWithoutAgentPort {
  constructor(private readonly context: DrizzleContext) {}

  async page(after: ChatId | null, limit: number): Promise<ChatsWithoutAgent> {
    const { db } = this.context;
    const rows = await db
      .select({ id: chat.id, currentRunId: chat.currentRunId })
      .from(chat)
      .where(
        and(
          eq(chat.scope, 'private'),
          isNull(chat.agentId),
          after ? gt(chat.id, after.value) : undefined,
        ),
      )
      .orderBy(asc(chat.id))
      .limit(limit);
    const ids = rows.map((row) => row.id);

    const [openProposals, privateArtifacts, proposed, held] = await Promise.all(
      [
        db.$count(
          chatMessage,
          and(
            inArray(chatMessage.chatId, ids),
            sql`${chatMessage.proposal}->>'state' = 'open'`,
          ),
        ),
        db.$count(
          artifact,
          and(inArray(artifact.chatId, ids), isNotNull(artifact.readerId)),
        ),
        db
          .select({ id: task.id })
          .from(task)
          .where(inArray(task.proposedInChatId, ids)),
        db
          .select({ id: taskHold.taskId, endedAt: taskHold.endedAt })
          .from(taskHold)
          .where(inArray(taskHold.chatId, ids)),
      ],
    );

    return {
      ids: ids.map((id) => ChatId.of(id)),
      running: rows.filter((row) => row.currentRunId !== null).length,
      openProposals,
      privateArtifacts,
      tasks: new Set([...proposed, ...held].map((each) => each.id)).size,
      heldTasks: held.filter((each) => each.endedAt === null).length,
    };
  }
}
