import type { WakeUpsPort } from '@agents/application/ports/wake-ups.port';
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import type { RoutineCancelledIntegrationEvent } from '@shared-kernel/application/integration-events/routine-cancelled.integration-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { AgentChats } from '@work/application/services/agent-chats.service';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatScope } from '@work/domain/value-objects/chat-scope.vo';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-27T09:00:00.000Z');
const RUN = RunId.of('run_1');
const JUNO = {
  id: AgentId.of('agent_juno'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  name: 'Juno',
};
const AGAIN = {
  kind: 'agents.agent-active-again.v1' as const,
  agentId: 'agent_juno',
  workspaceId: 'ws_1',
  teamId: 'team_1',
  stoppedAt: NOW.toISOString(),
  at: NOW.toISOString(),
};
const setup = ChatSetup.of({
  harness: HarnessId.of('claude-code'),
  model: null,
  effort: null,
  repositories: [],
});

const chatsOf = (paused = false, others: readonly Chat[] = []) => {
  let stored: Chat | null = null;
  let stopped = paused;
  let exists = true;
  const request = vi.fn(async () => 'waiting' as const);
  const keep = async (chat: Chat) => {
    stored = chat;
  };
  const chats = new AgentChats(
    partial<ChatRepository>({
      mainOf: async () => stored,
      idsWithUnreadBy: async () => others.map((each) => each.id),
      find: async (id) => others.find((each) => each.id.equals(id)) ?? null,
      add: keep,
      save: keep,
    }),
    {
      takenUp: async (chat) => chat.assignRun(RUN, NOW, setup),
      renewedUnlessQuiet: async (chat) => chat,
    },
    { generate: () => 'chat_1' },
    { now: () => NOW, sleep: async () => {} },
    { inTransaction: (work) => work() },
    { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    { exists: async () => exists, isPaused: async () => stopped },
    partial<PersonReaderPort>({
      find: async (id) => ({ id, name: 'Ada', image: null }),
    }),
    partial<WakeUpsPort>({ request }),
  );

  return {
    chats,
    request,
    main: () => stored,
    remove: () => {
      exists = false;
    },
    resume: () => {
      stopped = false;
    },
    answer: async () => {
      stored =
        stored?.runEnded(RUN, {
          session: HarnessSession.of('session_1'),
          claimedBy: null,
          lastWordsAt: NOW,
          endedAt: NOW,
        }).chat ?? null;
    },
  };
};

const chatIn = (scope: ChatScope): Chat => {
  const main = Chat.openMain({
    workspaceId: JUNO.workspaceId,
    teamId: JUNO.teamId,
    agent: JUNO.id,
    title: ChatTitle.of('Juno'),
    now: NOW,
    newId: () => 'chat_2',
  });

  return Chat.rehydrate({
    ...main,
    messages: [],
    scope,
    startedBy: scope.isShared ? null : UserId.of('user_ada'),
  });
};

const cancelled = (kind: 'agent' | 'person') =>
  partial<RoutineCancelledIntegrationEvent>({
    agentId: 'agent_juno',
    title: 'Weekly check',
    place: { kind: 'main', reference: null },
    by: { kind, id: 'user_ada' },
  });

describe('AgentChats', () => {
  it('opens nothing for an agent that is gone', async () => {
    const { chats, main, remove } = chatsOf();

    remove();
    await chats.follow(JUNO);

    expect(main()).toBeNull();
  });

  it('says hello at once, and once', async () => {
    const { chats, main, answer } = chatsOf();

    await chats.follow(JUNO);

    expect(main()?.running).toBe(true);

    await answer();
    await chats.follow(JUNO);

    expect(main()?.running).toBe(false);
  });

  it('says hello only once it starts again while it is paused', async () => {
    const { chats, main, resume } = chatsOf(true);

    await chats.follow(JUNO);

    expect(main()?.running).toBe(false);

    resume();
    await chats.activeAgain(AGAIN);

    expect(main()?.running).toBe(true);
  });

  it('wakes up once it is active again only when something came in', async () => {
    const { chats, answer, request } = chatsOf();
    await chats.follow(JUNO);
    await answer();

    await chats.activeAgain(AGAIN);

    expect(request).not.toHaveBeenCalled();

    await chats.planCancelled(cancelled('person'));
    await chats.activeAgain(AGAIN);

    expect(request).toHaveBeenCalledOnce();
  });

  it.each([
    [
      'the thread',
      ChatScope.thread(JUNO.id, MessagePosition.of(3)),
      { kind: 'thread', chatId: 'chat_2' },
    ],
    [
      'the private chat',
      ChatScope.private(JUNO.id),
      { kind: 'private', chatId: 'chat_2', personId: 'user_ada' },
    ],
  ])('wakes up in %s where news came in', async (_, scope, place) => {
    const { chats, answer, request } = chatsOf(false, [
      chatIn(scope).noted(ChatMessageBody.of('Ada stopped the run'), NOW),
    ]);
    await chats.follow(JUNO);
    await answer();

    await chats.activeAgain(AGAIN);

    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls).toMatchObject([
      [{ place, cause: { key: `resumed:${AGAIN.at}:chat_2` } }],
    ]);
  });

  it.each([
    ['came in before it stopped', '2026-12-27T09:00:01.000Z'],
    ['came in at a time that nobody knows', null],
  ])('leaves news in a thread that %s', async (_, stoppedAt) => {
    const { chats, answer, request } = chatsOf(false, [
      chatIn(ChatScope.thread(JUNO.id, MessagePosition.of(3))).noted(
        ChatMessageBody.of('Ada stopped the run'),
        NOW,
      ),
    ]);
    await chats.follow(JUNO);
    await answer();

    await chats.activeAgain({ ...AGAIN, stoppedAt });

    expect(request).not.toHaveBeenCalled();
  });

  it('hears that a person cancelled a plan, and not that it did so itself', async () => {
    const { chats, answer, main } = chatsOf();
    await chats.follow(JUNO);
    await answer();

    await chats.planCancelled(cancelled('agent'));

    expect(main()?.holdsNews).toBe(false);

    await chats.planCancelled(cancelled('person'));

    expect(main()?.messages.map((each) => each.body.value)).toContain(
      'Ada cancelled Weekly check.',
    );
  });
});
