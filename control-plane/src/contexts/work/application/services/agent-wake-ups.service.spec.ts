import type { AgentSpendingPort } from '@agents/application/ports/agent-spending.port';
import type { WakeUpsPort } from '@agents/application/ports/wake-ups.port';
import type { RunsPort } from '@runs/application/ports/runs.port';
import type { WakeUpAdmittedIntegrationEvent } from '@shared-kernel/application/integration-events/wake-up-admitted.integration-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { AgentWakeUps } from '@work/application/services/agent-wake-ups.service';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatScope } from '@work/domain/value-objects/chat-scope.vo';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { ChatWakeUp } from '@work/domain/value-objects/chat-wake-up.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-27T09:00:00.000Z');
const RUN = RunId.of('run_wake');
const setup = ChatSetup.of({
  harness: HarnessId.of('claude-code'),
  model: null,
  effort: null,
  repositories: [],
});

const idle = () =>
  Chat.openMain({
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    agent: AgentId.of('agent_juno'),
    title: ChatTitle.of('Juno'),
    now: NOW,
    newId: () => 'chat_1',
  })
    .assignRun(RunId.of('run_1'), NOW, setup)
    .runEnded(RunId.of('run_1'), {
      session: HarnessSession.of('session_1'),
      claimedBy: null,
      lastWordsAt: null,
      endedAt: NOW,
    }).chat;

const idleThread = () =>
  Chat.startThread({
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    startedBy: UserId.of('user_ada'),
    agent: AgentId.of('agent_juno'),
    startedFrom: MessagePosition.of(3),
    harness: HarnessId.of('claude-code'),
    body: ChatMessageBody.of('Which test was it?'),
    lines: [],
    now: NOW,
    newId: () => 'chat_2',
  })
    .assignRun(RunId.of('run_1'), NOW, setup)
    .runEnded(RunId.of('run_1'), {
      session: HarnessSession.of('session_1'),
      claimedBy: null,
      lastWordsAt: null,
      endedAt: NOW,
    }).chat;

const admitted = (
  place: WakeUpAdmittedIntegrationEvent['place'],
): WakeUpAdmittedIntegrationEvent => ({
  kind: 'agents.wake-up-admitted.v1',
  wakeUpId: 'wake_1',
  agentId: 'agent_juno',
  workspaceId: 'ws_1',
  teamId: 'team_1',
  place,
  trust: place.kind === 'outside' ? 'external' : 'internal',
  causes: [
    {
      kind: 'routine',
      key: 'routine:routine_1:1',
      subject: 'Checks failed',
      instruction: null,
      late: false,
      happened: null,
    },
  ],
});

const wakeUpsOf = (initial: Chat | null) => {
  let stored = initial;
  const wakeUps = {
    start: vi.fn(async (): Promise<'started' | 'over'> => 'started'),
    ended: vi.fn(async () => undefined),
    cancel: vi.fn(async () => undefined),
  };
  const charge = vi.fn(async () => undefined);
  const cancelIfQueued = vi.fn(async () => ({ outcome: 'claimed' as const }));
  const add = vi.fn(async (chat: Chat) => {
    stored = chat;
  });
  const waking = new AgentWakeUps(
    partial<ChatRepository>({
      find: async (id) => (stored?.id.equals(id) ? stored : null),
      mainOf: async () => stored,
      add,
      save: async (chat) => {
        stored = chat;
      },
    }),
    { takenUp: async (chat) => chat.assignRun(RUN, NOW, setup) },
    partial<WakeUpsPort>(wakeUps),
    partial<AgentSpendingPort>({ charge }),
    partial<RunsPort>({ cancelIfQueued }),
    { inTransaction: (work) => work() },
    { now: () => NOW, sleep: async () => {} },
  );

  return { waking, wakeUps, charge, cancelIfQueued, add, chat: () => stored };
};

describe('AgentWakeUps', () => {
  it('misses nothing more once a message of a person took the news along', () => {
    const working = idleThread()
      .addMessage({
        by: UserId.of('user_ada'),
        body: ChatMessageBody.of('And why?'),
        at: NOW,
      })
      .assignRun(RUN, NOW, setup)
      .noted(ChatMessageBody.of('Ada stopped the run'), NOW)
      .missWakeUp(NOW)
      .addMessage({
        by: UserId.of('user_ada'),
        body: ChatMessageBody.of('Anything new?'),
        at: NOW,
      });
    const last = MessagePosition.of(working.messages.length - 1);

    expect(working.missedWakeUp).toBe(true);
    expect(working.acknowledgeUpTo(RUN, last, NOW).missedWakeUp).toBe(false);
  });

  it.each([
    ['task-ended', true],
    ['resumed', true],
    ['task-asked', false],
    ['routine', false],
  ] as const)(
    'keeps in a thread that the agent missed a wake-up: %s, %s',
    async (kind, missed) => {
      const thread = idleThread();
      const { waking, chat } = wakeUpsOf(thread);
      const { trust: _, ...event } = admitted({
        kind: 'thread',
        reference: 'chat_2',
      });

      await waking.refused({
        ...event,
        kind: 'agents.wake-up-refused.v1',
        because: 'at-ceiling',
        causes: event.causes.map((cause) => ({ ...cause, kind })),
      });

      expect(chat()?.isOwedWakeUp).toBe(missed);
      expect(chat()?.assignRun(RUN, NOW, setup).missedWakeUp).toBe(false);
    },
  );

  it('gives the wake-up a run in the main chat, once', async () => {
    const { waking, chat } = wakeUpsOf(idle());
    const event = admitted({ kind: 'main', reference: null });

    await waking.onAdmitted(event);
    const first = chat();
    await waking.onAdmitted(event);

    expect(first?.currentWakeUp?.reference).toBe('wake_1');
    expect(chat()).toBe(first);
  });

  it('drops the message of a wake-up that is over, so that no run waits for it', async () => {
    const chat = idle().woken(
      ChatWakeUp.of({
        reference: 'wake_1',
        trust: 'internal',
        causes: admitted({ kind: 'main', reference: null }).causes,
      }),
      NOW,
    );
    const { waking, chat: stored } = wakeUpsOf(chat);

    await waking.over({
      ...admitted({ kind: 'main', reference: null }),
      kind: 'agents.wake-up-lapsed.v1',
    });

    expect(stored()?.wantsFollowUp).toBe(false);
  });

  it('starts no run for a wake-up that is over', async () => {
    const { waking, wakeUps, chat } = wakeUpsOf(idle());

    await waking.onAdmitted(admitted({ kind: 'main', reference: null }));
    wakeUps.start.mockResolvedValue('over');

    expect(await waking.starting(present(chat()), RUN)).toBe(false);
  });

  it('opens a thread of its own for something outside, once', async () => {
    const { waking, add, chat } = wakeUpsOf(null);
    const event = admitted({ kind: 'outside', reference: 'routine_1' });

    await waking.onAdmitted(event);
    await waking.onAdmitted(event);

    expect(add).toHaveBeenCalledOnce();
    expect(chat()?.title.value).toBe('Checks failed');
    expect(chat()?.currentWakeUp?.fromOutside).toBe(true);
  });

  it.each(['private', 'thread'] as const)(
    'cancels a wake-up whose %s chat is gone',
    async (kind) => {
      const { waking, wakeUps } = wakeUpsOf(null);

      await waking.onAdmitted(admitted({ kind, reference: 'chat_9' }));

      expect(wakeUps.cancel).toHaveBeenCalledWith('wake_1');
    },
  );

  it('gives a wake-up for a thread its run in that thread', async () => {
    const { waking, chat } = wakeUpsOf(
      Chat.rehydrate({
        ...idle(),
        id: ChatId.of('chat_2'),
        scope: ChatScope.thread(
          AgentId.of('agent_juno'),
          MessagePosition.of(3),
        ),
      }),
    );

    await waking.onAdmitted(admitted({ kind: 'thread', reference: 'chat_2' }));

    expect(chat()?.id.value).toBe('chat_2');
    expect(chat()?.currentWakeUp?.reference).toBe('wake_1');
  });

  it('says which run a wake-up has before that run is enqueued, and how it ended', async () => {
    const { waking, wakeUps, chat } = wakeUpsOf(idle());
    await waking.onAdmitted(admitted({ kind: 'main', reference: null }));
    const working = present(chat());

    await waking.starting(working, RUN);
    await waking.ended(working.id, RUN, true);
    await waking.ended(working.id, RUN, false);

    expect(wakeUps.start).toHaveBeenCalledWith('wake_1', RUN);
    expect(wakeUps.ended.mock.calls).toEqual([
      [RUN, 'spoke'],
      [RUN, 'failed'],
    ]);
  });

  it('says whose wake-up a run was, and what for', async () => {
    const { causes } = admitted({ kind: 'main', reference: null });
    const chat = idle()
      .woken(
        ChatWakeUp.of({ reference: 'wake_1', trust: 'internal', causes }),
        NOW,
      )
      .assignRun(RUN, NOW, setup);
    const { waking } = wakeUpsOf(chat);

    expect(await waking.wakeUpOf(chat.id, RUN)).toMatchObject({
      agent: AgentId.of('agent_juno'),
      causes: [{ kind: 'routine', key: 'routine:routine_1:1' }],
    });
    expect(await waking.wakeUpOf(chat.id, RunId.of('run_1'))).toBeNull();
  });

  it('counts a summary against the ceiling of the agent', async () => {
    const chat = idle().summarize(RUN, 'quiet');
    const { waking, charge, wakeUps } = wakeUpsOf(chat);

    await waking.starting(chat, RUN);

    expect(charge).toHaveBeenCalledWith({
      agentId: AgentId.of('agent_juno'),
      runId: RUN,
    });
    expect(wakeUps.start).not.toHaveBeenCalled();
  });

  it('cancels a run that nobody waits for when a person writes, and no other', async () => {
    const said = (chat: Chat) =>
      chat.addMessage({
        by: UserId.of('user_ada'),
        body: ChatMessageBody.of('Hi'),
        at: NOW,
      });
    const behind = wakeUpsOf(said(idle().summarize(RUN, 'quiet')));
    const answering = wakeUpsOf(said(said(idle()).assignRun(RUN, NOW, setup)));

    await behind.waking.letPersonGoFirst(idle().id);
    await answering.waking.letPersonGoFirst(idle().id);

    expect(behind.cancelIfQueued).toHaveBeenCalledOnce();
    expect(answering.cancelIfQueued).not.toHaveBeenCalled();
  });
});
