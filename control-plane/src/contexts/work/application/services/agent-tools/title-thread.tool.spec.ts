import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { TitleThreadTool } from '@work/application/services/agent-tools/title-thread.tool';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { ChatTitled } from '@work/domain/events/chat-titled.event';
import { ChatVersionConflictError } from '@work/domain/exceptions/chat-version-conflict.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { describe, expect, it } from 'vitest';

const JUNO = AgentId.of('agent_juno');
const CONTEXT = {
  workspaceId: 'ws_1',
  chatId: 'chat_1',
  teamId: 'team_1',
  requester: 'user_ada',
  target: null,
  agentId: JUNO.value,
  runId: 'run_1',
};
const INPUT = {
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  startedBy: UserId.of('user_ada'),
  agent: JUNO,
  harness: HarnessId.of('claude-code'),
  body: ChatMessageBody.of('Why do deploys take so long since Monday?'),
  lines: [],
  now: new Date('2026-12-30T09:00:00.000Z'),
  newId: () => 'chat_1',
};

const titling = (started = Chat.startThreadInTeam(INPUT), conflicts = 0) => {
  let chat = started;
  let saves = 0;
  chat.pullEvents();
  const tool = new TitleThreadTool(
    partial<ChatRepository>({
      find: async () => chat,
      save: async (saved) => {
        saves += 1;

        if (saves <= conflicts) {
          throw new ChatVersionConflictError(saved.id.value);
        }

        chat = saved;
      },
    }),
    { inTransaction: (work) => work() },
  );

  return { tool, chat: () => chat, saves: () => saves };
};

describe('TitleThreadTool', () => {
  it('gives a thread its title, and tells who reads it', async () => {
    const { tool, chat } = titling();

    expect((await tool.offerFor(CONTEXT)).briefing).toContain('title-thread');
    await tool.call(CONTEXT, { title: ' **Slow deploys**\n' });

    expect(chat().title.value).toBe('Slow deploys');
    expect(chat().pullEvents()).toEqual([
      new ChatTitled(chat().id, chat().workspaceId, null),
    ]);
  });

  it('works once', async () => {
    const { tool, chat } = titling();

    await tool.call(CONTEXT, { title: 'Slow deploys' });

    expect((await tool.offerFor(CONTEXT)).offered).toBe(false);
    await expect(tool.call(CONTEXT, { title: 'Other' })).rejects.toThrow(
      'has its title already',
    );
    expect(chat().title.value).toBe('Slow deploys');
  });

  it('works once, also with the words of the first message', async () => {
    const { tool, chat } = titling();

    await tool.call(CONTEXT, { title: INPUT.body.value });

    expect(chat().awaitsTitle).toBe(false);
    expect((await tool.offerFor(CONTEXT)).offered).toBe(false);
  });

  it('gives the title when somebody wrote in the thread meanwhile', async () => {
    const { tool, chat, saves } = titling(undefined, 1);

    await tool.call(CONTEXT, { title: 'Slow deploys' });

    expect(saves()).toBe(2);
    expect(chat().title.value).toBe('Slow deploys');
  });

  it.each([
    [
      'the thread of a message',
      Chat.startThread({ ...INPUT, startedFrom: MessagePosition.of(1) }),
    ],
    ['a private chat', Chat.start(INPUT)],
  ])('is not there in %s', async (_, chat) => {
    const { tool } = titling(chat);

    expect((await tool.offerFor(CONTEXT)).offered).toBe(false);
    await expect(tool.call(CONTEXT, { title: 'Other' })).rejects.toThrow(
      'has its title already',
    );
  });
});
