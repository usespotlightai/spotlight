import { ApplicationError } from '@shared-kernel/application/errors/application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { ReopenChatCommand } from '@work/application/commands/chat.commands';
import { ReopenChatHandler } from '@work/application/commands/handlers/reopen-chat.handler';
import { ChatLoader } from '@work/application/services/chat-loader.service';
import { workAccessSeeing } from '@work/application/services/work-access.fake-spec';
import type { WorkAccess } from '@work/application/services/work-access.service';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-10-11T09:00:00.000Z');
const clock: ClockPort = { now: () => NOW, sleep: async () => {} };

const chatOf = () =>
  Chat.start({
    agent: AgentId.of('agent_juno'),
    lines: [],
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    startedBy: UserId.of('user_1'),
    harness: HarnessId.of('claude-code'),
    body: ChatMessageBody.of('Plan the retries.'),
    now: new Date('2026-10-11T08:00:00.000Z'),
    newId: () => 'chat_1',
  });

const handling = (
  chat: Chat | null,
  access: WorkAccess = workAccessSeeing(() => true),
) => {
  const saved: Chat[] = [];
  const debug = vi.fn();
  const chats = partial<ChatRepository>({
    find: vi.fn(async () => chat),
    save: vi.fn(async (each: Chat) => {
      saved.push(each);
    }),
  });
  const handler = new ReopenChatHandler(
    new ChatLoader(chats, access),
    chats,
    clock,
    partial<LoggerPort>({ debug }),
  );

  return { handler, saved, debug };
};

describe('ReopenChatHandler', () => {
  it('reopens a resolved chat and logs it', async () => {
    const { handler, saved, debug } = handling(
      chatOf().resolve(UserId.of('user_1'), NOW),
    );

    await handler.execute(new ReopenChatCommand('chat_1', 'acme', 'user_1'));

    expect(saved[0]?.resolvedAt).toBeNull();
    expect(debug).toHaveBeenCalledWith(
      { chatId: 'chat_1', action: 'reopen' },
      expect.any(String),
    );
  });

  it('saves nothing for a chat that is not resolved', async () => {
    const { handler, saved } = handling(chatOf());

    await handler.execute(new ReopenChatCommand('chat_1', 'acme', 'user_1'));

    expect(saved).toEqual([]);
  });

  it('knows no chat that somebody else started', async () => {
    const { handler, saved } = handling(chatOf());

    await expect(
      handler.execute(new ReopenChatCommand('chat_1', 'acme', 'user_2')),
    ).rejects.toBeInstanceOf(ApplicationError);
    expect(saved).toEqual([]);
  });

  it('knows no chat that does not exist', async () => {
    const { handler } = handling(null);

    await expect(
      handler.execute(new ReopenChatCommand('chat_9', 'acme', 'user_1')),
    ).rejects.toBeInstanceOf(ApplicationError);
  });
  it('knows no chat in another workspace than the one the caller names', async () => {
    const { handler, saved } = handling(
      chatOf().resolve(UserId.of('user_1'), NOW),
    );

    await expect(
      handler.execute(new ReopenChatCommand('chat_1', 'globex', 'user_1')),
    ).rejects.toMatchObject({ kind: 'not-found' });
    expect(saved).toEqual([]);
  });

  it('knows no chat for its starter once they left the workspace', async () => {
    const { handler, saved } = handling(
      chatOf().resolve(UserId.of('user_1'), NOW),
      workAccessSeeing(() => false),
    );

    await expect(
      handler.execute(new ReopenChatCommand('chat_1', 'acme', 'user_1')),
    ).rejects.toMatchObject({ kind: 'not-found' });
    expect(saved).toEqual([]);
  });
});
