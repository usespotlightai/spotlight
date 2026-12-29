import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-27T09:00:00.000Z');
const RUN = RunId.of('run_1');
const HARNESS = HarnessId.of('dev');

// Its first message is taken along by the run in progress.
const working = () =>
  Chat.start({
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    startedBy: UserId.of('user_ada'),
    agent: AgentId.of('agent_juno'),
    harness: HARNESS,
    body: ChatMessageBody.of('Which test was it?'),
    lines: [],
    now: NOW,
    newId: () => 'chat_1',
  }).assignRun(
    RUN,
    NOW,
    ChatSetup.of({
      harness: HARNESS,
      model: null,
      effort: null,
      repositories: [],
    }),
  );

const asked = (chat: Chat) =>
  chat.addMessage({
    by: UserId.of('user_ada'),
    body: ChatMessageBody.of('And why?'),
    at: NOW,
  });

const told = (chat: Chat, words = 'Ada stopped the run') =>
  chat.noted(ChatMessageBody.of(words), NOW);

const last = (chat: Chat) => MessagePosition.of(chat.messages.length - 1);

describe('a wake-up that the agent of a chat missed', () => {
  it('is over once the run in progress took all the news along', () => {
    const chat = asked(told(working())).missWakeUp(NOW);

    expect(chat.acknowledgeUpTo(RUN, last(chat), NOW).missedWakeUp).toBe(false);
  });

  it('is not over while some of the news is unread', () => {
    const before = asked(told(working()));
    const chat = told(before, 'Ada deleted the task').missWakeUp(NOW);

    expect(chat.acknowledgeUpTo(RUN, last(before), NOW).missedWakeUp).toBe(
      true,
    );
  });

  it('is not over when a message is read before the news arrives', () => {
    const chat = asked(working()).missWakeUp(NOW);

    expect(chat.acknowledgeUpTo(RUN, last(chat), NOW).missedWakeUp).toBe(true);
  });

  it('is not over when the run in progress fails', () => {
    const chat = asked(told(working())).missWakeUp(NOW).runEnded(RUN, {
      session: null,
      claimedBy: null,
      lastWordsAt: null,
      endedAt: NOW,
    }).chat;

    expect(chat.missedWakeUp).toBe(true);
  });
});
