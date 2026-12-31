import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { DeleteChatsWithoutAgent } from '@work/application/services/delete-chats-without-agent.service';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatScope } from '@work/domain/value-objects/chat-scope.vo';
import { describe, expect, it, vi } from 'vitest';

const COUNTS = {
  running: 1,
  openProposals: 2,
  privateArtifacts: 3,
  heldTasks: 1,
};

const deleting = (chats: Readonly<Record<string, ChatScope | null>>) => {
  const removed: string[] = [];
  const error = vi.fn();
  let transactions = 0;
  const service = new DeleteChatsWithoutAgent(
    {
      page: async (after, limit) => ({
        ids: Object.keys(chats)
          .filter((id) => !after || id > after.value)
          .slice(0, limit)
          .map((id) => ChatId.of(id)),
        tasks: 4,
        ...COUNTS,
      }),
    },
    {
      findUnchanging: async (id) => {
        if (id.value === 'unreadable') {
          throw new Error('unreadable');
        }

        const scope = chats[id.value];
        const chat = (gone: boolean): Chat =>
          partial<Chat>({
            id: ChatId.of(gone ? `${id.value} deleted` : id.value),
            scope: scope ?? ChatScope.rehydrate('private', null),
            deleted: () => chat(true),
          });

        return scope ? chat(false) : null;
      },
      remove: async (chat) => {
        removed.push(chat.id.value);
      },
    },
    {
      inTransaction: (work) => {
        transactions += 1;

        return work();
      },
    },
    partial<LoggerPort>({ info: vi.fn(), error }),
  );

  return { service, removed, error, transactions: () => transactions };
};

const OLD = ChatScope.rehydrate('private', null);

describe('DeleteChatsWithoutAgent', () => {
  it('only counts unless it is told to delete', async () => {
    const { service, removed, transactions } = deleting({ a: OLD, b: OLD });

    expect(
      await service.page({ after: null, limit: 5, deletes: false }),
    ).toEqual({
      ...COUNTS,
      chats: 2,
      keptTasks: 4,
      deleted: 0,
      failed: 0,
      next: null,
    });
    expect(removed).toEqual([]);
    expect(transactions()).toBe(0);
  });

  it('deletes each chat in a transaction of its own', async () => {
    const { service, removed, transactions } = deleting({ a: OLD, b: OLD });

    expect(
      await service.page({ after: null, limit: 5, deletes: true }),
    ).toMatchObject({ chats: 2, deleted: 2 });
    expect(removed).toEqual(['a deleted', 'b deleted']);
    expect(transactions()).toBe(2);
  });

  it('leaves a chat that is gone or has an agent by the time it gets there', async () => {
    const { service, removed } = deleting({
      a: null,
      b: ChatScope.private(AgentId.of('agent_1')),
      c: OLD,
    });

    expect(
      await service.page({ after: null, limit: 5, deletes: true }),
    ).toMatchObject({ chats: 3, deleted: 1 });
    expect(removed).toEqual(['c deleted']);
  });

  it('goes on after a chat that it cannot delete, and says which one failed', async () => {
    const { service, removed, error } = deleting({
      a: OLD,
      unreadable: OLD,
      z: OLD,
    });

    expect(
      await service.page({ after: null, limit: 5, deletes: true }),
    ).toMatchObject({ chats: 3, deleted: 2, failed: 1, next: null });
    expect(removed).toEqual(['a deleted', 'z deleted']);
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ chatId: 'unreadable' }),
      'Could not delete a chat without an agent',
    );
  });

  it('names the last chat of a full page as the next cursor', async () => {
    const { service } = deleting({ a: OLD, b: OLD, c: OLD });
    const page = (after: ChatId | null) =>
      service.page({ after, limit: 2, deletes: false });

    expect((await page(null)).next).toBe('b');
    expect((await page(ChatId.of('b'))).next).toBeNull();
  });
});
