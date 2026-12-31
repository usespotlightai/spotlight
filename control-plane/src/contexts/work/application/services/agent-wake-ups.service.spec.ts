import type { AgentSpendingPort } from '@agents/application/ports/agent-spending.port';
import type { WakeUpsPort } from '@agents/application/ports/wake-ups.port';
import type { RunsPort } from '@runs/application/ports/runs.port';
import type { WakeUpAdmittedIntegrationEvent } from '@shared-kernel/application/integration-events/wake-up-admitted.integration-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { AgentWakeUps } from '@work/application/services/agent-wake-ups.service';
import { tasksFollowedBy } from '@work/application/services/followed-tasks.fake-spec';
import { standInsAmong } from '@work/application/services/main-chat-stand-ins.fake-spec';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatScope } from '@work/domain/value-objects/chat-scope.vo';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { ChatWakeUp } from '@work/domain/value-objects/chat-wake-up.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { TaskQuestion } from '@work/domain/value-objects/task-question.vo';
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

const wakeUpsOf = (
  initial: Chat | null,
  isGone = false,
  takenUp = async (chat: Chat) => chat.assignRun(RUN, NOW, setup),
  tasks: Pick<TaskRepository, 'find'> = tasksFollowedBy(
    AgentId.of('agent_juno'),
  ),
) => {
  let stored = initial;
  const wakeUps = {
    start: vi.fn(async (): Promise<'started' | 'over'> => 'started'),
    ended: vi.fn(async () => undefined),
    cancel: vi.fn(async () => undefined),
    causesFor: vi.fn<WakeUpsPort['causesFor']>(async () => null),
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
    { takenUp },
    partial<WakeUpsPort>(wakeUps),
    partial<AgentSpendingPort>({ charge }),
    partial<RunsPort>({ cancelIfQueued }),
    standInsAmong(() => (stored ? [stored] : [])),
    { inTransaction: (work) => work() },
    { now: () => NOW, sleep: async () => {} },
    { hasMain: async () => !isGone },
    tasks,
  );

  return { waking, wakeUps, charge, cancelIfQueued, add, chat: () => stored };
};

describe('AgentWakeUps', () => {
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

      expect(chat()?.missedWakeUp).toBe(missed);
      expect(chat()?.assignRun(RUN, NOW, setup).missedWakeUp).toBe(false);
    },
  );

  it('keeps in the main chat what only the cause says, once', async () => {
    const { waking, chat } = wakeUpsOf(idle());
    const { trust: _, ...event } = admitted({ kind: 'main', reference: null });
    const refused = {
      ...event,
      kind: 'agents.wake-up-refused.v1' as const,
      because: 'at-ceiling' as const,
      causes: event.causes.map((cause) => ({
        ...cause,
        kind: 'task-ended' as const,
        instruction: 'Goal goal_1: its task task_1 is merged.',
      })),
    };

    await waking.refused(refused);
    await waking.refused(refused);

    expect(chat()?.holdsNews).toBe(true);
    expect(
      chat()?.messages.filter((each) => each.body.value.includes('is merged')),
    ).toHaveLength(1);
  });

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

  it('starts nothing for what waits in the chat when a wake-up lapses, late or not', async () => {
    const event = admitted({ kind: 'main', reference: null });
    // A stopped run gave back what a person had asked.
    const behind = idle()
      .addMessage({
        by: UserId.of('user_ada'),
        body: ChatMessageBody.of('Delete the old logs.'),
        at: NOW,
      })
      .assignRun(RUN, NOW, setup)
      .woken(
        ChatWakeUp.of({
          reference: 'wake_1',
          trust: 'internal',
          causes: event.causes,
        }),
        NOW,
      )
      .runEndedWithoutSession(RUN);

    for (const over of [
      { ...event, kind: 'agents.wake-up-lapsed.v1' as const },
      { ...event, kind: 'agents.wake-up-cancelled.v1' as const },
      {
        ...event,
        kind: 'agents.wake-up-cancelled.v1' as const,
        because: 'took-too-long' as const,
      },
    ]) {
      const { waking, chat } = wakeUpsOf(behind);

      await waking.over(over);

      expect(chat()?.running).toBe(false);
      expect(chat()?.unacknowledged.map(({ kind }) => kind)).toContain(
        'message',
      );
    }
  });

  it.each([undefined, 'took-too-long' as const])(
    'closes the thread of a question that got no run, once its wake-up is over: %s',
    async (because) => {
      // Nothing could run for the agent just then.
      const { waking, chat } = wakeUpsOf(null, false, async (each) => each);
      const event = admitted({
        kind: 'question',
        reference: TaskQuestion.of(TaskId.of('task_1'), NotePosition.of(3))
          .reference,
      });

      await waking.onAdmitted(event);
      expect(chat()?.running).toBe(false);
      expect(chat()?.resolvedAt).toBeNull();

      await waking.over({
        ...event,
        kind: 'agents.wake-up-cancelled.v1',
        because,
      });
      expect(chat()?.resolvedAt).toEqual(NOW);
    },
  );

  it('says in the chat that a wake-up took too long, and tells the next run, once', async () => {
    const causes = [
      {
        kind: 'task-asked' as const,
        key: 'task-asked:task_1:3',
        subject: 'Fix the build',
        instruction: null,
        late: false,
        happened: null,
      },
    ];
    const chat = idle().woken(
      ChatWakeUp.of({ reference: 'wake_1', trust: 'internal', causes }),
      NOW,
    );
    const { waking, chat: stored } = wakeUpsOf(chat);
    const event = {
      ...admitted({ kind: 'main', reference: null }),
      kind: 'agents.wake-up-cancelled.v1' as const,
      causes,
      because: 'took-too-long' as const,
    };

    await waking.over(event);
    const told = stored();
    await waking.over(event);

    expect(stored()).toBe(told);
    expect(told?.wantsFollowUp).toBe(false);
    expect(
      told?.messages.flatMap(({ wakeUp }) => wakeUp?.tookTooLong ?? []),
    ).toEqual([true]);

    const notes = told?.messages.filter(({ kind }) => kind === 'noted') ?? [];

    expect(notes.map(({ body }) => body.value)).toEqual([
      'Spotlight ended your work on the question of this task, because it took too long: task_1.\n\nWhat is still open there is with people now, so don’t answer it unless somebody tags you there. If you know something that helps them, use answer-task with --how pass-on.',
    ]);
  });

  it('says nothing to the agent when a view took too long', async () => {
    const causes = [
      {
        kind: 'view-asked' as const,
        key: 'view-asked:task_1:3',
        subject: 'Fix the build',
        instruction: null,
        late: false,
        happened: null,
      },
    ];
    const { waking, chat: stored } = wakeUpsOf(
      idle().woken(
        ChatWakeUp.of({ reference: 'wake_1', trust: 'internal', causes }),
        NOW,
      ),
    );

    await waking.over({
      ...admitted({ kind: 'main', reference: null }),
      kind: 'agents.wake-up-cancelled.v1',
      causes,
      because: 'took-too-long',
    });

    expect(stored()?.wantsFollowUp).toBe(false);
    expect(
      stored()?.messages.flatMap(({ wakeUp }) => wakeUp?.tookTooLong ?? []),
    ).toEqual([true]);
    expect(stored()?.messages.some(({ kind }) => kind === 'noted')).toBe(false);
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

  it('opens no thread for the question of an agent that is gone, and lets the wake-up go', async () => {
    const { waking, wakeUps, add } = wakeUpsOf(null, true);

    await waking.onAdmitted(
      admitted({ kind: 'question', reference: 'task_1:0' }),
    );

    expect(add).not.toHaveBeenCalled();
    expect(wakeUps.cancel).toHaveBeenCalledWith('wake_1');
  });

  const asking = {
    ...admitted({ kind: 'question', reference: 'task_1:0' }),
    causes: [
      {
        kind: 'task-asked' as const,
        key: 'task-asked:task_1:0',
        subject: 'Fix the login',
        instruction: null,
        late: false,
        happened: null,
      },
    ],
  };

  it.each([
    [false, null],
    [true, 'only-answers'],
  ] as const)(
    'opens the thread of a question with the limit of its task: %s, %s',
    async (onlyAnswers, limit) => {
      const { waking, chat } = wakeUpsOf(
        null,
        false,
        undefined,
        tasksFollowedBy(AgentId.of('agent_juno'), { onlyAnswers }),
      );

      await waking.onAdmitted(asking);
      const opened = chat();
      await waking.onAdmitted(asking);

      expect(opened?.limit).toBe(limit);
      expect(chat()).toBe(opened);
      expect(opened?.messages[0]?.wakeUp?.taskFromOutside).toBe(onlyAnswers);
    },
  );

  it.each([
    ['another agent looks after', tasksFollowedBy(AgentId.of('agent_milo'))],
    ['somebody deleted', { find: async () => null }],
  ])(
    'opens no thread for the question of a task that %s, and lets the wake-up go',
    async (_, tasks) => {
      const { waking, wakeUps, add } = wakeUpsOf(null, false, undefined, tasks);

      await waking.onAdmitted(asking);

      expect(add).not.toHaveBeenCalled();
      expect(wakeUps.cancel).toHaveBeenCalledWith('wake_1');
    },
  );

  it('says whose wake-up a run was, and what for', async () => {
    const { causes } = admitted({ kind: 'main', reference: null });
    const chat = idle()
      .woken(
        ChatWakeUp.of({ reference: 'wake_1', trust: 'internal', causes }),
        NOW,
      )
      .assignRun(RUN, NOW, setup);
    const { waking, wakeUps } = wakeUpsOf(chat);

    wakeUps.causesFor.mockResolvedValue(causes);

    expect(await waking.wakeUpOf(chat.id, RUN)).toMatchObject({
      agent: AgentId.of('agent_juno'),
      causes: [{ kind: 'routine', key: 'routine:routine_1:1' }],
      tookTooLong: false,
      mayNotAnswer: false,
    });
    expect(await waking.wakeUpOf(chat.id, RunId.of('run_1'))).toBeNull();

    // The chat still names a question that was closed since. What the wake-up is for now counts.
    wakeUps.causesFor.mockResolvedValue([]);
    expect(await waking.wakeUpOf(chat.id, RUN)).toMatchObject({ causes: [] });

    // Its wake-up was over before the run began.
    wakeUps.causesFor.mockResolvedValue(null);
    expect(await waking.wakeUpOf(chat.id, RUN)).toBeNull();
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
