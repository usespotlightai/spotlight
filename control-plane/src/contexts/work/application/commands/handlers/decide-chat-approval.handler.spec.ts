import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { InputSchema } from '@shared-kernel/domain/value-objects/input-schema.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { DecideChatApprovalCommand } from '@work/application/commands/chat.commands';
import { DecideChatApprovalHandler } from '@work/application/commands/handlers/decide-chat-approval.handler';
import { ChatLoader } from '@work/application/services/chat-loader.service';
import { workAccessSeeing } from '@work/application/services/work-access.fake-spec';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { ChatVersionConflictError } from '@work/domain/exceptions/chat-version-conflict.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ApprovalNeeded } from '@work/domain/value-objects/approval-needed.vo';
import { ApprovalSubject } from '@work/domain/value-objects/approval-subject.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { ToolCall } from '@work/domain/value-objects/tool-call.vo';
import { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-27T09:00:00.000Z');
const COMMENT = Tool.of('linear.comment');

const waiting = () =>
  Chat.openMain({
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    agent: AgentId.of('agent_juno'),
    title: ChatTitle.of('Juno'),
    now: NOW,
    newId: () => 'chat_1',
  })
    .assignRun(RunId.of('run_1'), NOW)
    .clearFor({
      subject: ApprovalSubject.toolCall(
        ToolCall.of(COMMENT, ToolInputs.of({ issue: 'ENG-1' }), {
          issue: InputSchema.of({ type: 'string' }),
        }),
      ),
      needed: ApprovalNeeded.of(COMMENT.value, 'It posts publicly.'),
      body: ChatMessageBody.of('I need your approval.'),
      intent: null,
      by: RunId.of('run_1'),
      at: NOW,
    }).chat;

const declinedByBea = () =>
  waiting().decideApproval({
    position: MessagePosition.of(1),
    decision: 'dismissed',
    by: UserId.of('user_bea'),
    reason: 'Not this week.',
    edits: null,
    told: ChatMessageBody.of('Bea said no.'),
    at: NOW,
  });

// The first save fails, because the chat became `meanwhile` after it was read.
const deciding = (meanwhile: () => Chat) => {
  const find = vi.fn(async () => meanwhile()).mockResolvedValueOnce(waiting());
  const saved: Chat[] = [];
  const save = vi
    .fn(async (chat: Chat) => {
      saved.push(chat);
    })
    .mockRejectedValueOnce(new ChatVersionConflictError('chat_1'));
  const chats = partial<ChatRepository>({ find, save });
  const access = workAccessSeeing(() => true, {
    members: [UserId.of('user_ada')],
  });
  const handler = new DecideChatApprovalHandler(
    new ChatLoader(chats, access),
    chats,
    access,
    partial<PersonReaderPort>({ find: async () => null }),
    { takenUp: async (chat) => chat },
    { now: () => NOW, sleep: async () => {} },
    { inTransaction: (work) => work() },
  );

  return {
    find,
    saved,
    approve: () =>
      handler.execute(
        new DecideChatApprovalCommand(
          'team_1',
          'chat_1',
          1,
          'user_ada',
          'approved',
          '',
          null,
        ),
      ),
  };
};

describe('DecideChatApprovalHandler', () => {
  it('decides once on the chat as it is now, when it changed meanwhile', async () => {
    const { approve, find, saved } = deciding(waiting);

    await approve();

    expect(find).toHaveBeenCalledTimes(2);
    expect(saved).toHaveLength(1);
    expect(saved[0]?.messages).toHaveLength(waiting().messages.length + 1);
  });

  it('decides nothing when another person was faster', async () => {
    const { approve, saved } = deciding(declinedByBea);

    await expect(approve()).rejects.toMatchObject({ kind: 'conflict' });
    expect(saved).toEqual([]);
  });
});
