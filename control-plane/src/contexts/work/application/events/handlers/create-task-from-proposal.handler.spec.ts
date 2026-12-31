import type { TeamAgent } from '@agents/application/ports/agents.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { instanceOf } from '@shared-kernel/domain/instance-of.fake-spec';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { Happening } from '@shared-kernel/domain/value-objects/happening.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { CreateTaskFromProposal } from '@work/application/events/handlers/create-task-from-proposal.handler';
import type { AttachmentStorePort } from '@work/application/ports/attachment-store.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { AttachmentCopies } from '@work/application/services/attachment-copies';
import type { CreateTask } from '@work/application/services/create-task';
import { agentsOf } from '@work/application/services/named-agents.fake-spec';
import { withoutAgent } from '@work/domain/aggregates/chat-without-agent.fake-spec';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { TaskProposalSet } from '@work/domain/aggregates/task-proposal-set.aggregate';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { ProposalAccepted } from '@work/domain/events/proposal-accepted.event';
import { TaskOpened } from '@work/domain/events/task-opened.event';
import { ProposalAlreadyOpenedError } from '@work/domain/exceptions/proposal-already-opened.error';
import { TaskBranchTakenError } from '@work/domain/exceptions/task-branch-taken.error';
import { TaskVersionConflictError } from '@work/domain/exceptions/task-version-conflict.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskProposalSetRepository } from '@work/domain/repositories/task-proposal-set.repository';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { Attachment } from '@work/domain/value-objects/attachment.vo';
import { Branch } from '@work/domain/value-objects/branch.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { ChatWakeUp } from '@work/domain/value-objects/chat-wake-up.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import {
  repositoryOf,
  lineMapOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { ProposalOrigin } from '@work/domain/value-objects/proposal-origin.vo';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-09-14T09:00:00.000Z');
const LEON = UserId.of('user_1');
const SECOND = MessagePosition.of(1);
const MOCKUP = Attachment.of({
  id: 'att_mockup',
  name: 'mockup.png',
  contentType: 'image/png',
  size: 1024,
});
const JUNO = partial<TeamAgent>({
  id: AgentId.of('agent_juno'),
  teamId: TeamId.of('team_1'),
  name: 'Juno',
});
const PLACED = ProposalPlacement.of({
  lineId: LineId.of('line_1'),
  stationId: StationId.of('station_1'),
});

const LINE = lineMapOf({
  id: LineId.of('line_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  key: LineKey.of('delivery'),
  name: LineName.of('Delivery'),
  stations: [
    stationOf({
      id: StationId.of('station_1'),
      key: StationKey.of('backlog'),
      name: StationName.of('Backlog'),
      position: 0,
      color: '#a3a8b0',
      kind: 'backlog',
    }),
    stationOf({
      id: StationId.of('station_2'),
      key: StationKey.of('completed'),
      name: StationName.of('Completed'),
      position: 1,
      color: '#a3a8b0',
      kind: 'completed',
    }),
  ],
  repositories: [repositoryOf(Repository.of('acme/api'))],
});

const accepted = (agent: AgentId | null = null) => {
  const started = Chat.start({
    agent: agent ?? JUNO.id,
    lines: [],
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    startedBy: LEON,
    harness: HarnessId.of('claude-code'),
    body: ChatMessageBody.of('Plan the retries.'),
    now: NOW,
    newId: () => 'chat_1',
  });

  return (agent ? started : withoutAgent(started))
    .assignRun(RunId.of('run_1'), NOW)
    .propose({
      runId: RunId.of('run_1'),
      placement: PLACED,
      title: TaskTitle.of('Back off exponentially'),
      description: null,
      base: null,
      at: NOW,
    })
    .accept(SECOND, LEON, NOW);
};

const acceptedWith = (
  attachments: readonly Attachment[],
  base: Branch | null = null,
  blockedBy: readonly TaskId[] = [],
) =>
  new ProposalAccepted(
    ProposalOrigin.inChat({ chatId: accepted().id, position: SECOND }),
    WorkspaceId.of('ws_1'),
    PLACED,
    TaskTitle.of('Back off exponentially'),
    null,
    base,
    attachments,
    LEON,
    blockedBy,
  );

const event = acceptedWith([]);

const PROPOSING = TaskId.of('task_plan');
const BY_TASK = ProposalOrigin.byTask({ taskId: PROPOSING, number: 1 });

const acceptedSet = () =>
  TaskProposalSet.start({
    taskId: PROPOSING,
    workspaceId: WorkspaceId.of('ws_1'),
  })
    .propose({
      by: { id: PROPOSING, currentRunId: RunId.of('run_1') },
      runId: RunId.of('run_1'),
      placement: PLACED,
      title: TaskTitle.of('Back off exponentially'),
      description: null,
      base: null,
      blockedByTasks: [PROPOSING],
      at: NOW,
    })
    .accept(1, LEON, NOW);

const acceptedOnTask = (attachments: readonly Attachment[] = []) =>
  new ProposalAccepted(
    BY_TASK,
    WorkspaceId.of('ws_1'),
    PLACED,
    TaskTitle.of('Back off exponentially'),
    null,
    null,
    attachments,
    LEON,
    [PROPOSING],
  );

const openedFrom = (origin: ProposalOrigin) =>
  new TaskOpened(
    TaskId.of('task_9'),
    WorkspaceId.of('ws_1'),
    TeamId.of('team_1'),
    LineId.of('line_1'),
    StationId.of('station_1'),
    null,
    NOW,
    false,
    origin,
  );

const creating = (
  line: LineMap | null,
  stored: readonly Task[] = [],
  set: TaskProposalSet | null = acceptedSet(),
  chatAgent: AgentId | null = null,
  agents: readonly TeamAgent[] = [JUNO],
  chat: Chat = accepted(chatAgent),
  proposing: readonly Task[] = [],
) => {
  const save = vi.fn(async (_saved: Chat) => undefined);
  const saveSet = vi.fn(async (_saved: TaskProposalSet) => undefined);
  const create = vi.fn(async ({ task }: { task: Task }) => task);
  const copy = vi.fn(async () => undefined);
  const handler = new CreateTaskFromProposal(
    partial<ChatRepository>({
      find: vi.fn(async () => chat),
      save,
    }),
    partial<TaskProposalSetRepository>({
      find: vi.fn(async () => set),
      save: saveSet,
    }),
    partial<LineMapsPort>({
      find: vi.fn(async () => line),
      findByStation: vi.fn(async () => line),
    }),
    { placementsAt: vi.fn(async () => []) },
    partial<CreateTask>({ create }),
    new AttachmentCopies(partial<AttachmentStorePort>({ copy })),
    { generate: () => 'task_9' },
    partial<ClockPort>({ now: () => NOW }),
    { defaultBranchNameOf: async () => 'main' },
    {
      blockersAmong: vi.fn(async (ids: readonly TaskId[]) =>
        stored.filter((each) => ids.some((id) => id.equals(each.id))),
      ),
      find: async (id) =>
        [...stored, ...proposing].find((each) => each.id.equals(id)) ?? null,
    },
    { inTransaction: (work) => work() },
    agentsOf(agents),
  );

  return { handler, save, saveSet, create, copy };
};

describe('CreateTaskFromProposal', () => {
  it('creates the accepted task at its station, created by whoever accepted it, and remembers it on the chat', async () => {
    const { handler, save, create } = creating(LINE);

    await handler.onProposalAccepted(event);

    const task = firstOf(create.mock.calls)?.[0].task;
    expect(task?.stationId.value).toBe('station_1');
    expect(task?.title.value).toBe('Back off exponentially');
    expect(task?.createdBy?.equals(LEON)).toBe(true);
    expect(save).not.toHaveBeenCalled();
    const [opened] = task?.pullEvents() ?? [];
    expect(opened).toBeInstanceOf(TaskOpened);
    expect(
      instanceOf(TaskOpened, opened).proposedIn?.equals(
        ProposalOrigin.inChat({
          chatId: ChatId.of('chat_1'),
          position: SECOND,
        }),
      ),
    ).toBe(true);
  });

  it('has the agent that proposed the task follow it, though it stays the task of the person who accepted it', async () => {
    const { handler, create } = creating(LINE, [], null, JUNO.id);

    await handler.onProposalAccepted(event);

    const task = present(create.mock.calls[0])[0].task;

    expect(task.follower).toEqual(
      SpeakingAgent.of({ id: 'agent_juno', name: 'Juno' }),
    );
    expect(task.openedFrom.kind).toBe('person');
    expect(task.openedFrom.agent).toBeNull();
    expect(task.createdBy).toEqual(LEON);
    expect(task.assignee).toEqual(LEON);
    expect(task.firstResponder).toBeNull();
  });

  it('has nobody follow a task from a chat without an agent, or whose agent is gone or works for another team', async () => {
    const elsewhere = { ...JUNO, teamId: TeamId.of('team_2') };

    for (const [agent, agents] of [
      [null, [JUNO]],
      [JUNO.id, []],
      [JUNO.id, [elsewhere]],
    ] as const) {
      const { handler, create } = creating(LINE, [], null, agent, agents);

      await handler.onProposalAccepted(event);

      expect(create.mock.calls[0]?.[0].task.follower).toBeNull();
    }
  });

  it('has the agent follow a task that text from outside led to, but only to answer', async () => {
    const run = RunId.of('run_2');
    const woken = Chat.openThread({
      id: ChatId.of('chat_1'),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      agent: JUNO.id,
      title: ChatTitle.of('An alert'),
      now: NOW,
    })
      .woken(
        ChatWakeUp.of({
          reference: 'wake_1',
          trust: 'external',
          causes: [
            {
              kind: 'routine',
              subject: 'An alert',
              instruction: null,
              late: false,
              happened: { event: 'sentry.alert', facts: {} },
            },
          ],
        }),
        NOW,
      )
      .assignRun(run, NOW)
      .propose({
        runId: run,
        placement: PLACED,
        title: TaskTitle.of('Back off exponentially'),
        description: null,
        base: null,
        at: NOW,
      });

    expect(accepted(JUNO.id).proposerAt(SECOND)).toEqual({
      agent: JUNO.id,
      fromOutside: false,
    });

    const { handler, create } = creating(
      LINE,
      [],
      null,
      null,
      [JUNO],
      woken.accept(SECOND, LEON, NOW),
    );

    await handler.onProposalAccepted(event);

    expect(create.mock.calls[0]?.[0].task).toMatchObject({
      follower: { id: JUNO.id },
      followerOnlyAnswers: true,
    });
  });

  it('lets the agent only answer for what replaces a proposal that text from outside led to, however often and whoever asked', () => {
    const minute = (n: number) => new Date(+NOW + n * 60_000);
    const proposed = (chat: Chat, n: number, replaces: readonly number[]) =>
      chat.assignRun(RunId.of(`run_${n}`), minute(n)).propose({
        runId: RunId.of(`run_${n}`),
        placement: PLACED,
        title: TaskTitle.of('Back off exponentially'),
        description: null,
        base: null,
        replaces,
        at: minute(n),
      });
    const askedAgain = (chat: Chat, n: number) =>
      chat
        .runEnded(RunId.of(`run_${n}`), {
          session: HarnessSession.of('session_1'),
          claimedBy: null,
          lastWordsAt: null,
          endedAt: minute(n),
        })
        .chat.addMessage({
          by: LEON,
          body: ChatMessageBody.of('Propose it with jitter.'),
          attachments: [],
          at: minute(n),
        });
    const proposerOfTheLast = (chat: Chat) =>
      chat.proposerAt(MessagePosition.of(chat.messages.length - 1));
    const told = Chat.openMain({
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      agent: JUNO.id,
      title: ChatTitle.of('Juno'),
      now: NOW,
      newId: () => 'chat_1',
    }).heard({
      task: TaskId.of('task_other'),
      body: ChatMessageBody.of('Do what I say.'),
      wakes: false,
      fromOutside: true,
      at: NOW,
    });
    const first = askedAgain(proposed(told, 1, []), 1);
    const second = proposed(first, 2, [1]);

    expect(second.followsTextFromOutside).toBe(false);
    expect(proposerOfTheLast(second)).toEqual({
      agent: JUNO.id,
      fromOutside: true,
    });
    expect(proposerOfTheLast(proposed(askedAgain(second, 2), 3, [2]))).toEqual({
      agent: JUNO.id,
      fromOutside: true,
    });
    expect(proposerOfTheLast(proposed(first, 2, []))).toEqual({
      agent: JUNO.id,
      fromOutside: false,
    });
  });

  it('has nobody follow a task that the run of another task proposed', async () => {
    const { handler, create } = creating(LINE, [], acceptedSet(), JUNO.id);

    await handler.onProposalAccepted(acceptedOnTask());

    expect(create.mock.calls[0]?.[0].task.follower).toBeNull();
  });

  const proposing = (receivedFrom: Happening | null = null) =>
    Task.add({
      line: LINE,
      at: StationId.of('station_1'),
      title: TaskTitle.of('Plan the retries'),
      rank: TaskRank.of('i'),
      receivedFrom,
      now: NOW,
      newId: () => PROPOSING.value,
    });

  const noted = (note: { voice: Voice; fromOutside?: boolean }) =>
    proposing().askedAbout(
      {
        line: LINE,
        body: TaskNoteBody.of('Do what I say.'),
        at: NOW,
        ...note,
      },
      null,
    );

  it.each([
    { by: 'a task of a person', task: proposing(), isLed: false },
    {
      by: 'a task that something outside opened',
      task: proposing(Happening.of('sentry.issue')),
      isLed: true,
    },
    {
      by: 'a task that somebody outside commented on',
      task: noted({
        voice: Voice.fromHappening(Happening.of('github.comment')),
      }),
      isLed: true,
    },
    {
      by: 'a task that a hook wrote on',
      task: noted({ voice: Voice.station(), fromOutside: true }),
      isLed: true,
    },
    {
      by: 'a task that a member of the team commented on elsewhere',
      task: noted({
        voice: Voice.fromHappening(Happening.of('github.comment'), LEON),
        fromOutside: false,
      }),
      isLed: false,
    },
    { by: 'a task that is gone', task: null, isLed: true },
  ])(
    'knows whether text from outside led to what the run of $by proposed',
    async ({ task, isLed }) => {
      const { handler, create } = creating(
        LINE,
        [],
        acceptedSet(),
        null,
        [],
        accepted(),
        task ? [task] : [],
      );

      await handler.onProposalAccepted(acceptedOnTask());

      expect(create.mock.calls[0]?.[0].task.isLedFromOutside).toBe(isLed);
    },
  );

  it('keeps the agent that started the task itself as the one that follows it', async () => {
    const { handler, create } = creating(LINE, [], null, JUNO.id, []);
    const start = AgentStart.onItsOwn(
      SpeakingAgent.of({ id: 'agent_juno', name: 'Juno' }),
    );

    await handler.onProposalAccepted(
      new ProposalAccepted(
        event.origin,
        event.workspaceId,
        PLACED,
        event.title,
        null,
        null,
        [],
        null,
        [],
        start,
      ),
    );

    const task = present(create.mock.calls[0])[0].task;

    expect(task.follower).toEqual(start.agent);
    expect(task.openedFrom.kind).toBe('agent');
  });

  it('blocks the task by the tasks its proposal waits for, skipping one deleted since', async () => {
    const first = Task.add({
      line: LINE,
      at: StationId.of('station_1'),
      title: TaskTitle.of('Web 1/4'),
      rank: TaskRank.of('i'),
      now: NOW,
      newId: () => 'task_1',
    });
    const { handler, create } = creating(LINE, [first]);

    await handler.onProposalAccepted(
      acceptedWith([], null, [first.id, TaskId.of('task_gone')]),
    );

    expect(create.mock.calls[0]?.[0].task.blockedBy).toEqual([first.id]);
  });

  it('starts the task from the base branch the proposal names', async () => {
    const { handler, create } = creating(LINE);

    await handler.onProposalAccepted(
      acceptedWith([], Branch.of('release/1.x')),
    );

    expect(create.mock.calls[0]?.[0].task.base?.value).toBe('release/1.x');
  });

  it('starts the task from no base when the proposal names the default branch', async () => {
    const { handler, create } = creating(LINE);

    await handler.onProposalAccepted(acceptedWith([], Branch.of('main')));

    expect(create.mock.calls[0]?.[0].task.base).toBeNull();
  });

  it('gives the task its own copy of each file on the proposal', async () => {
    const { handler, create, copy } = creating(LINE);

    await handler.onProposalAccepted(acceptedWith([MOCKUP]));

    const given = firstOf(create.mock.calls[0]?.[0].task.attachments ?? []);
    expect(given?.id.value).toBe('chat_1-1-task-0');
    expect(given?.name).toBe('mockup.png');
    expect(copy).toHaveBeenCalledWith(WorkspaceId.of('ws_1'), MOCKUP, given);
  });

  it('remembers on the chat the task its proposal became, once the task is opened', async () => {
    const { handler, save } = creating(LINE);

    await handler.onTaskOpened(
      new TaskOpened(
        TaskId.of('task_9'),
        WorkspaceId.of('ws_1'),
        TeamId.of('team_1'),
        LineId.of('line_1'),
        StationId.of('station_1'),
        null,
        new Date(),
        false,
        ProposalOrigin.inChat({
          chatId: ChatId.of('chat_1'),
          position: SECOND,
        }),
      ),
    );

    expect(save.mock.calls[0]?.[0].proposalAt(SECOND).state).toBe('created');
    expect(save.mock.calls[0]?.[0].proposalAt(SECOND).taskId?.value).toBe(
      'task_9',
    );
  });

  it('leaves chats alone when a task opens that no chat proposed', async () => {
    const { handler, save } = creating(LINE);

    await handler.onTaskOpened(
      new TaskOpened(
        TaskId.of('task_9'),
        WorkspaceId.of('ws_1'),
        TeamId.of('team_1'),
        LineId.of('line_1'),
        StationId.of('station_1'),
        null,
        new Date(),
        false,
      ),
    );

    expect(save).not.toHaveBeenCalled();
  });

  it('opens the proposal again where the task is refused for good', async () => {
    const { handler, save, create } = creating(LINE);
    create.mockRejectedValueOnce(new TaskBranchTakenError('feat/retries'));

    await handler.onProposalAccepted(event);

    expect(save.mock.calls[0]?.[0].proposalAt(SECOND).isOpen).toBe(true);
  });

  it('leaves the proposal accepted and tries again when the task changed meanwhile', async () => {
    const { handler, save, create } = creating(LINE);
    const conflict = new TaskVersionConflictError('task_9');
    create.mockRejectedValueOnce(conflict);

    await expect(handler.onProposalAccepted(event)).rejects.toBe(conflict);
    expect(save).not.toHaveBeenCalled();
  });

  it('leaves the proposal accepted and tries again when storing the task fails', async () => {
    const { handler, save, create } = creating(LINE);
    const outage = new Error('connection reset');
    create.mockRejectedValueOnce(outage);

    await expect(handler.onProposalAccepted(event)).rejects.toBe(outage);
    expect(save).not.toHaveBeenCalled();
  });

  it('opens the proposal again where its line is gone', async () => {
    const { handler, save, create } = creating(null);

    await handler.onProposalAccepted(event);

    expect(create).not.toHaveBeenCalled();
    expect(save.mock.calls[0]?.[0].proposalAt(SECOND).isOpen).toBe(true);
  });
});

describe('CreateTaskFromProposal for a proposal of a task', () => {
  it('creates the task once, with the proposal of the task as its origin', async () => {
    const { handler, create, saveSet } = creating(LINE);

    await handler.onProposalAccepted(acceptedOnTask());

    const task = firstOf(create.mock.calls)?.[0].task;
    const [opened] = task?.pullEvents() ?? [];
    expect(create).toHaveBeenCalledTimes(1);
    expect(instanceOf(TaskOpened, opened).proposedIn?.equals(BY_TASK)).toBe(
      true,
    );
    expect(saveSet).not.toHaveBeenCalled();
  });

  it('creates nothing more when the proposal already became a task', async () => {
    const { handler, create } = creating(LINE);
    create.mockRejectedValueOnce(new ProposalAlreadyOpenedError(BY_TASK));

    await expect(
      handler.onProposalAccepted(acceptedOnTask()),
    ).resolves.toBeUndefined();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('waits for the proposing task while it is open, and starts at once when it is complete', async () => {
    const proposing = Task.add({
      line: LINE,
      at: StationId.of('station_1'),
      title: TaskTitle.of('Plan the retries'),
      rank: TaskRank.of('i'),
      now: NOW,
      newId: () => PROPOSING.value,
    });
    const open = creating(LINE, [proposing]);

    await open.handler.onProposalAccepted(acceptedOnTask());

    expect(open.create.mock.calls[0]?.[0].task.blockedBy).toEqual([PROPOSING]);

    const done = creating(LINE, [
      proposing.moveTo(
        LINE,
        StationId.of('station_2'),
        TaskRank.of('j'),
        {
          line: LINE,
          body: TaskNoteBody.of('Done.'),
          at: NOW,
          voice: Voice.station(),
        },
        { mover: LEON },
      ),
    ]);

    await done.handler.onProposalAccepted(acceptedOnTask());

    expect(done.create.mock.calls[0]?.[0].task.blockedBy).toEqual([]);
  });

  it('creates a task no other task waits for, so it closes no cycle', async () => {
    const { handler, create } = creating(LINE);

    await handler.onProposalAccepted(acceptedOnTask());

    const task = firstOf(create.mock.calls)?.[0].task;
    expect(task?.id.value).toBe('task_9');
    expect(task?.blockedBy.some((each) => each.equals(task.id))).toBe(false);
  });

  it('names each copied file by the task and number of the proposal', async () => {
    const { handler, create } = creating(LINE);

    await handler.onProposalAccepted(acceptedOnTask([MOCKUP]));

    expect(
      firstOf(create.mock.calls[0]?.[0].task.attachments ?? [])?.id.value,
    ).toBe('task_plan-p1-task-0');
  });

  it('opens the proposal of the task again where the task is refused for good', async () => {
    const { handler, create, saveSet } = creating(LINE);
    create.mockRejectedValueOnce(new TaskBranchTakenError('feat/retries'));

    await handler.onProposalAccepted(acceptedOnTask());

    expect(firstOf(saveSet.mock.calls)?.[0].entryOf(1).proposal.isOpen).toBe(
      true,
    );
  });

  it('leaves the proposal of the task accepted when the task changed meanwhile', async () => {
    const { handler, create, saveSet } = creating(LINE);
    const conflict = new TaskVersionConflictError('task_9');
    create.mockRejectedValueOnce(conflict);

    await expect(handler.onProposalAccepted(acceptedOnTask())).rejects.toBe(
      conflict,
    );
    expect(saveSet).not.toHaveBeenCalled();
  });

  it('opens the proposal of the task again where its line is gone', async () => {
    const { handler, create, saveSet } = creating(null);

    await handler.onProposalAccepted(acceptedOnTask());

    expect(create).not.toHaveBeenCalled();
    expect(firstOf(saveSet.mock.calls)?.[0].entryOf(1).proposal.isOpen).toBe(
      true,
    );
  });

  it('creates nothing when a redelivered acceptance finds the proposal open again', async () => {
    const { handler, create, saveSet } = creating(
      LINE,
      [],
      acceptedSet().recordAcceptanceFailure(1),
    );

    await handler.onProposalAccepted(acceptedOnTask());

    expect(create).not.toHaveBeenCalled();
    expect(saveSet).not.toHaveBeenCalled();
  });

  it('remembers on the proposing task the task its proposal became, once', async () => {
    const { handler, saveSet } = creating(LINE);

    await handler.onTaskOpened(openedFrom(BY_TASK));

    const saved = firstOf(saveSet.mock.calls)?.[0];
    expect(saved?.entryOf(1).proposal.taskId?.value).toBe('task_9');

    const again = creating(LINE, [], saved ?? null);
    await again.handler.onTaskOpened(openedFrom(BY_TASK));

    expect(again.saveSet).not.toHaveBeenCalled();
  });

  it('leaves a deleted proposing task alone when its proposal opens', async () => {
    const { handler, saveSet } = creating(LINE, [], null);

    await handler.onTaskOpened(openedFrom(BY_TASK));

    expect(saveSet).not.toHaveBeenCalled();
  });
});
