import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { TellChatOfTaskEnding } from '@work/application/events/handlers/tell-chat-of-task-ending.handler';
import { ChatBriefing } from '@work/application/rendering/chat-briefing';
import { standInsAmong } from '@work/application/services/main-chat-stand-ins.fake-spec';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { TaskEndingReported } from '@work/domain/events/task-ending-reported.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { TaskEnding } from '@work/domain/value-objects/task-ending.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-27T09:00:00.000Z');
const ADA = UserId.of('user_1');

const idle = () =>
  Chat.start({
    agent: AgentId.of('agent_juno'),
    lines: [],
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    startedBy: ADA,
    harness: HarnessId.of('claude-code'),
    body: ChatMessageBody.of('Plan the retries.'),
    now: NOW,
    newId: () => 'chat_1',
  })
    .assignRun(RunId.of('run_1'), NOW)
    .runEnded(RunId.of('run_1'), {
      session: HarnessSession.of('session_1'),
      claimedBy: null,
      lastWordsAt: null,
      endedAt: NOW,
    }).chat;

const ended = new TaskEndingReported(
  TaskId.of('task_1'),
  WorkspaceId.of('ws_1'),
  ChatId.of('chat_1'),
  TaskEnding.of({
    task: TaskId.of('task_1'),
    title: TaskTitle.of('Back off'),
    state: 'completed',
    pullRequests: [PullRequestUrl.of('https://github.com/acme/web/pull/7')],
  }),
  NOW,
);

const using = (stored: Chat | null) => {
  const saved: Chat[] = [];
  const handler = new TellChatOfTaskEnding(
    partial<ChatRepository>({
      find: async () => saved[saved.length - 1] ?? stored,
      save: async (each: Chat) => {
        saved.push(each);
      },
    }),
    partial<TransactionPort>({
      inTransaction: <T>(work: () => Promise<T>) => work(),
    }),
    standInsAmong(),
  );

  return { handler, saved };
};

describe('TellChatOfTaskEnding', () => {
  it('shows the end in the chat and starts no run', async () => {
    const { handler, saved } = using(idle());

    await handler.on(ended);

    expect(saved[0]?.messages[1]?.kind).toBe('task-ended');
    expect(saved[0]?.running).toBe(false);
    expect(saved[0]?.wantsFollowUp).toBe(false);
  });

  it('hears a repeated delivery once', async () => {
    const { handler, saved } = using(idle());

    await handler.on(ended);
    await handler.on(ended);

    expect(saved).toHaveLength(1);
  });

  it('gives the end to the agent with the next message of the person', async () => {
    const { handler, saved } = using(idle());

    await handler.on(ended);

    const told = saved[0].addMessage({
      by: ADA,
      body: ChatMessageBody.of('What is next?'),
      at: NOW,
    });

    expect(told.wantsFollowUp).toBe(true);
    expect(
      ChatBriefing.followUp(
        told,
        told.unacknowledged.map((each) => each.position),
        new Map(),
      ),
    ).toBe(
      [
        'Sunday, 27 December 2026 at 09:00 (UTC)',
        'From Spotlight: the task “Back off” (task_1) that you proposed is completed.',
        'Its pull requests: https://github.com/acme/web/pull/7',
        'Message 2, Sunday, 27 December 2026 at 09:00 (UTC)\n\nWhat is next?',
      ].join('\n\n'),
    );
  });

  it('does nothing for a chat that is gone', async () => {
    const { handler, saved } = using(null);

    await handler.on(ended);

    expect(saved).toEqual([]);
  });
});
