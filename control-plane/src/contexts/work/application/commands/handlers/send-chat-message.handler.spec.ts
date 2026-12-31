import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { Effort } from '@shared-kernel/domain/value-objects/effort.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { HarnessModel } from '@shared-kernel/domain/value-objects/harness-model.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { SendChatMessageCommand } from '@work/application/commands/chat.commands';
import { SendChatMessageHandler } from '@work/application/commands/handlers/send-chat-message.handler';
import { processedEventsInMemory } from '@work/application/ports/processed-events.fake-spec';
import type { ChatLoader } from '@work/application/services/chat-loader.service';
import type { FilesLoader } from '@work/application/services/files-loader.service';
import type { TracesLoader } from '@work/application/services/traces-loader.service';
import { withoutAgent } from '@work/domain/aggregates/chat-without-agent.fake-spec';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-10-03T09:00:00.000Z');

const chatOnOpus = () =>
  Chat.start({
    agent: AgentId.of('agent_juno'),
    lines: [],
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    startedBy: UserId.of('user_1'),
    harness: HarnessId.of('claude-code'),
    model: HarnessModel.of('opus'),
    effort: Effort.of('high'),
    body: ChatMessageBody.fromInput('Plan the retries.'),
    now: NOW,
    newId: () => 'chat_1',
  });

const sendMessage = async (
  model?: string | null,
  effort?: string | null,
  messageId: string | null = null,
  processed = processedEventsInMemory(),
  chat = withoutAgent(chatOnOpus()),
) => {
  const saved: Chat[] = [];

  await new SendChatMessageHandler(
    partial<ChatLoader>({ openedBy: async () => chat }),
    partial<ChatRepository>({
      save: async (chat: Chat) => {
        saved.push(chat);
      },
    }),
    partial<FilesLoader>({
      handedOver: async () => [],
      takenIn: async () => undefined,
    }),
    partial<TracesLoader>({ shared: async () => [] }),
    { takenUp: async (chat: Chat) => chat },
    partial<ClockPort>({ now: () => NOW }),
    partial<TransactionPort>({
      inTransaction: <T>(work: () => Promise<T>) => work(),
    }),
    processed,
  ).execute(
    new SendChatMessageCommand(
      'team_1',
      'chat_1',
      'user_1',
      'Think harder.',
      [],
      [],
      model,
      effort,
      messageId,
    ),
  );

  const sent = firstOf(saved);
  return {
    saves: saved.length,
    model: sent?.model?.value ?? null,
    effort: sent?.effort?.value ?? null,
  };
};

describe('SendChatMessageHandler', () => {
  it('leaves the model and effort to the agent in the chat', async () => {
    expect(
      await sendMessage('sonnet', 'low', null, undefined, chatOnOpus()),
    ).toMatchObject({ saves: 1, model: 'opus', effort: 'high' });
  });

  it('keeps the chat’s model and effort where the message names none', async () => {
    expect(await sendMessage()).toMatchObject({
      model: 'opus',
      effort: 'high',
    });
  });

  it('goes back to the harness default where the message says null', async () => {
    expect(await sendMessage(null, null)).toMatchObject({
      model: null,
      effort: null,
    });
  });

  it('answers with the model and effort the message picks', async () => {
    expect(await sendMessage('sonnet', 'low')).toMatchObject({
      model: 'sonnet',
      effort: 'low',
    });
  });

  it('rejects an empty model or an effort that is no level at all', async () => {
    await expect(sendMessage('')).rejects.toMatchObject({ kind: 'invalid' });
    await expect(sendMessage(undefined, 'enormous')).rejects.toMatchObject({
      kind: 'invalid',
    });
  });

  it('adds a message with an id once, however often it arrives', async () => {
    const processed = processedEventsInMemory();
    const send = async (id: string) =>
      (await sendMessage(undefined, undefined, id, processed)).saves;

    expect(await send('message_1')).toBe(1);
    expect(await send('message_1')).toBe(0);
    expect(await send('message_2')).toBe(1);
  });
});
