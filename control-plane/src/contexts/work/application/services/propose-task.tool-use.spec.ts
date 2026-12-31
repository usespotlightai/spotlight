import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { AttachmentStorePort } from '@work/application/ports/attachment-store.port';
import type {
  ChatToolContext,
  TaskToolContext,
} from '@work/application/ports/integration-tools.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { AttachmentCopies } from '@work/application/services/attachment-copies';
import { ChatTaskProposer } from '@work/application/services/chat-task-proposer';
import { ProposeTaskToolUse } from '@work/application/services/propose-task.tool-use';
import { TaskRunProposer } from '@work/application/services/task-run-proposer';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { TaskProposalSet } from '@work/domain/aggregates/task-proposal-set.aggregate';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { ChatVersionConflictError } from '@work/domain/exceptions/chat-version-conflict.error';
import { InvalidAttachmentError } from '@work/domain/exceptions/invalid-attachment.error';
import { InvalidChatTransitionError } from '@work/domain/exceptions/invalid-chat-transition.error';
import { InvalidTaskBlockerError } from '@work/domain/exceptions/invalid-task-blocker.error';
import { InvalidTaskProposalError } from '@work/domain/exceptions/invalid-task-proposal.error';
import { InvalidToolInputError } from '@work/domain/exceptions/invalid-tool-input.error';
import { NowhereToProposeError } from '@work/domain/exceptions/nowhere-to-propose.error';
import { TaskProposalVersionConflictError } from '@work/domain/exceptions/task-proposal-version-conflict.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskProposalSetRepository } from '@work/domain/repositories/task-proposal-set.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { Attachment } from '@work/domain/value-objects/attachment.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import {
  deliveryLineOf,
  lineMapOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { ProposalPosition } from '@work/domain/value-objects/proposal-position.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-09-14T09:00:00.000Z');

const MOCKUP = Attachment.of({
  id: 'att_mockup',
  name: 'mockup.png',
  contentType: 'image/png',
  size: 1024,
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
      id: StationId.of('station_3'),
      key: StationKey.of('spec'),
      name: StationName.of('Spec'),
      position: 1,
      color: '#5c66d9',
      kind: 'work',
      harness: HarnessId.of('claude-code'),
    }),
    stationOf({
      id: StationId.of('station_2'),
      key: StationKey.of('completed'),
      name: StationName.of('Completed'),
      position: 2,
      color: '#a3a8b0',
      kind: 'completed',
    }),
  ],
});

const OTHER_TEAM = lineMapOf({
  id: LineId.of('line_9'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_9'),
  key: LineKey.of('elsewhere'),
  name: LineName.of('Elsewhere'),
  stations: [
    stationOf({
      id: StationId.of('station_9'),
      key: StationKey.of('backlog'),
      name: StationName.of('Backlog'),
      position: 0,
      color: '#a3a8b0',
      kind: 'backlog',
    }),
    stationOf({
      id: StationId.of('station_10'),
      key: StationKey.of('completed'),
      name: StationName.of('Completed'),
      position: 1,
      color: '#a3a8b0',
      kind: 'completed',
    }),
  ],
});

const existing = (
  title: string,
  at: { line: typeof LINE; stationId: StationId } = {
    line: LINE,
    stationId: StationId.of('station_1'),
  },
) =>
  Task.add({
    line: at.line,
    at: at.stationId,
    title: TaskTitle.of(title),
    rank: TaskRank.between(null, null),
    now: NOW,
    newId: () => `task_${title.toLowerCase().replace(/\W+/g, '_')}`,
  });

const LINES = partial<LineMapsPort>({
  ofTeam: async (teamId) =>
    [LINE, OTHER_TEAM].filter((line) => line.teamId.equals(teamId)),
  findByStation: async (stationId) =>
    [LINE, OTHER_TEAM].find((line) => line.stationAt(stationId)) ?? null,
});

const proposing = ({
  chats = partial<ChatRepository>({}),
  proposalSets = partial<TaskProposalSetRepository>({}),
  tasks = [] as readonly Task[],
  copy = vi.fn(async () => undefined),
}: {
  chats?: ChatRepository;
  proposalSets?: TaskProposalSetRepository;
  tasks?: readonly Task[];
  copy?: () => Promise<void>;
}) => {
  const found = partial<TaskRepository>({
    find: async (id) => tasks.find((task) => task.id.equals(id)) ?? null,
    blockersAmong: async (ids) =>
      tasks.filter((task) => ids.some((id) => id.equals(task.id))),
  });
  const copies = new AttachmentCopies(partial<AttachmentStorePort>({ copy }));
  const clock = partial<ClockPort>({ now: () => NOW });

  return new ProposeTaskToolUse(
    new ChatTaskProposer(chats, LINES, found, copies, clock, {
      inTransaction: (work) => work(),
    }),
    new TaskRunProposer(
      proposalSets,
      LINES,
      found,
      copies,
      { generate: () => 'copy_1' },
      clock,
    ),
  );
};

const using = ({
  proposed = false,
  tasks = [],
}: {
  readonly proposed?: boolean | number;
  readonly tasks?: readonly Task[];
} = {}) => {
  const started = Chat.start({
    agent: AgentId.of('agent_juno'),
    lines: [],
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    startedBy: UserId.of('user_1'),
    harness: HarnessId.of('claude-code'),
    body: ChatMessageBody.of('Plan the retries.'),
    attachments: [MOCKUP],
    now: NOW,
    newId: () => 'chat_1',
  }).assignRun(RunId.of('run_1'), NOW);
  const chat = Array.from({ length: Number(proposed) }).reduce<Chat>(
    (proposing) =>
      proposing.propose({
        runId: RunId.of('run_1'),
        placement: ProposalPlacement.of({
          lineId: LineId.of('line_1'),
          stationId: StationId.of('station_1'),
        }),
        title: TaskTitle.of('Back off exponentially'),
        description: null,
        base: null,
        at: NOW,
      }),
    started,
  );
  chat.pullEvents();

  const dispatch = vi.fn(async (_events: readonly unknown[]) => undefined);
  const save = vi.fn(async (saved: Chat) => {
    await dispatch(saved.pullEvents());
  });
  const copy = vi.fn(async () => undefined);
  const tool = proposing({
    chats: partial<ChatRepository>({ find: async () => chat, save }),
    tasks,
    copy,
  });
  const context: ChatToolContext = {
    kind: 'chat',
    runId: RunId.of('run_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    chatId: chat.id,
    teamId: TeamId.of('team_1'),
    requester: null,
    approver: null,
  };

  return { tool, context, save, dispatch, copy };
};

describe('ProposeTaskToolUse', () => {
  it('is the propose-task tool', () => {
    expect(using().tool.tool.value).toBe('propose-task');
  });

  it('keeps a proposal in the chat for the person to decide on, and says it was proposed', async () => {
    const { tool, context, save } = using();

    const answer = await tool.call(
      context,
      ToolInputs.of({
        line: 'delivery',
        station: 'backlog',
        title: 'Back off exponentially',
        description: 'Double the wait each time.',
      }),
    );

    const proposal = firstOf(save.mock.calls)?.[0].proposalAt(
      MessagePosition.of(1),
    );
    expect(proposal?.placement.stationId.value).toBe('station_1');
    expect(proposal?.description?.value).toBe('Double the wait each time.');
    expect(answer).toEqual({
      proposed: 'Back off exponentially',
      number: 1,
      line: 'delivery',
      station: 'backlog',
      next: expect.stringContaining('The person decides') as unknown,
    });
  });

  it('proposes again on the chat as it now is when a message changed it meanwhile', async () => {
    const { tool, context, save, copy } = using();
    save.mockRejectedValueOnce(new ChatVersionConflictError('chat_1'));

    const answer = await tool.call(
      context,
      ToolInputs.of({
        line: 'delivery',
        station: 'backlog',
        title: 'Back off exponentially',
        attach: ['att_mockup'],
      }),
    );

    expect(save).toHaveBeenCalledTimes(2);
    expect(copy).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[1]?.[0].messages[1]?.attachments).toHaveLength(1);
    expect(answer).toMatchObject({
      proposed: 'Back off exponentially',
      number: 1,
    });
  });

  it.each([
    ['once', ['1']],
    ['twice', ['1', '#1']],
  ])(
    'replaces the earlier proposal it names by number %s, and says so once',
    async (_, replaces) => {
      const { tool, context, save } = using({ proposed: true });

      const answer = await tool.call(
        context,
        ToolInputs.of({
          line: 'delivery',
          station: 'backlog',
          title: 'Back off with jitter',
          replaces,
        }),
      );

      const saved = firstOf(save.mock.calls)?.[0];
      expect(saved?.proposalAt(MessagePosition.of(1)).state).toBe('replaced');
      expect(saved?.proposalAt(MessagePosition.of(2)).isOpen).toBe(true);
      expect(answer).toMatchObject({ number: 2, replaced: [1] });
    },
  );

  it('proposes nothing where a replaced proposal is not named by its number', async () => {
    const { tool, context, save } = using({ proposed: true });

    await expect(
      tool.call(
        context,
        ToolInputs.of({
          line: 'delivery',
          station: 'backlog',
          title: 'Back off with jitter',
          replaces: ['the first one'],
        }),
      ),
    ).rejects.toThrow(InvalidToolInputError);
    expect(save).not.toHaveBeenCalled();
  });

  it('makes a proposal wait for the earlier ones it names by number, and says so', async () => {
    const { tool, context, save } = using({ proposed: true });

    const answer = await tool.call(
      context,
      ToolInputs.of({
        line: 'delivery',
        station: 'backlog',
        title: 'Web 2/4',
        'blocked-by': ['1'],
      }),
    );

    const saved = firstOf(save.mock.calls)?.[0];
    expect(saved?.proposalAt(MessagePosition.of(2)).blockedBy).toEqual([
      ProposalPosition.of(1),
    ]);
    expect(answer).toMatchObject({ number: 2, blockedBy: [1] });
  });

  it.each([
    ['one list', ['1,2']],
    ['the flag repeated', ['1', '2']],
    ['the same one named twice', ['1', '#1', '2', ' 2 ']],
  ])(
    'makes a proposal wait for the earlier ones named as %s, each once',
    async (_, blockedBy) => {
      const { tool, context, save } = using({ proposed: 2 });

      const answer = await tool.call(
        context,
        ToolInputs.of({
          line: 'delivery',
          station: 'backlog',
          title: 'Web 3/4',
          'blocked-by': blockedBy,
        }),
      );

      expect(
        firstOf(save.mock.calls)?.[0].proposalAt(MessagePosition.of(3))
          .blockedBy,
      ).toEqual([ProposalPosition.of(1), ProposalPosition.of(2)]);
      expect(answer).toMatchObject({ number: 3, blockedBy: [1, 2] });
    },
  );

  it('answers with the number to name the proposal by', async () => {
    const { tool, context } = using({ proposed: true });

    const answer = await tool.call(
      context,
      ToolInputs.of({ line: 'delivery', station: 'backlog', title: 'Web' }),
    );

    expect(answer).toMatchObject({
      number: 2,
      next: expect.stringContaining(
        'This is proposal 2. Name it by that number wherever you refer to it, as in --blocked-by 2',
      ) as unknown,
    });
  });

  it('says the form a proposal number takes where one is not', async () => {
    const { tool, context } = using({ proposed: true });

    await expect(
      tool.call(
        context,
        ToolInputs.of({
          line: 'delivery',
          station: 'backlog',
          title: 'Web',
          replaces: ['first'],
        }),
      ),
    ).rejects.toThrow(
      'replaces takes proposal numbers, not "first". Write --replaces 2 for one, and --replaces 2,3 or --replaces 2 --replaces 3 for more',
    );
  });

  it('makes a proposal wait for an open task of the team, named by its id', async () => {
    const api = existing('API');
    const { tool, context, save } = using({ proposed: true, tasks: [api] });

    const answer = await tool.call(
      context,
      ToolInputs.of({
        line: 'delivery',
        station: 'backlog',
        title: 'Web 2/4',
        'blocked-by': ['1', api.id.value],
      }),
    );

    const proposal = firstOf(save.mock.calls)?.[0].proposalAt(
      MessagePosition.of(2),
    );
    expect(proposal?.blockedBy).toEqual([ProposalPosition.of(1)]);
    expect(proposal?.blockedByTasks).toEqual([api.id]);
    expect(answer).toMatchObject({ blockedBy: [1, api.id.value] });
  });

  it.each([
    [
      'a task it does not know',
      () => [],
      'task_missing',
      InvalidToolInputError,
    ],
    [
      'a completed task',
      () => [
        existing('Done').moveTo(
          LINE,
          StationId.of('station_2'),
          TaskRank.of('i'),
          {
            line: LINE,
            body: TaskNoteBody.of('Done.'),
            at: NOW,
            voice: Voice.station(),
          },
          { mover: UserId.of('user_1') },
        ),
      ],
      'task_done',
      InvalidTaskBlockerError,
    ],
    [
      'a task of another team',
      () => [
        existing('Theirs', {
          line: OTHER_TEAM,
          stationId: StationId.of('station_9'),
        }),
      ],
      'task_theirs',
      InvalidTaskBlockerError,
    ],
  ])('proposes nothing that waits for %s', async (_, found, id, refusal) => {
    const { tool, context, save } = using({ tasks: found() });

    await expect(
      tool.call(
        context,
        ToolInputs.of({
          line: 'delivery',
          station: 'backlog',
          title: 'Web 2/4',
          'blocked-by': [id],
        }),
      ),
    ).rejects.toThrow(refusal);
    expect(save).not.toHaveBeenCalled();
  });

  it('proposes nothing where a proposal it waits for is not named by its number', async () => {
    const { tool, context, save } = using({ proposed: true });

    await expect(
      tool.call(
        context,
        ToolInputs.of({
          line: 'delivery',
          station: 'backlog',
          title: 'Web 2/4',
          'blocked-by': ['the first one'],
        }),
      ),
    ).rejects.toThrow(InvalidToolInputError);
    expect(save).not.toHaveBeenCalled();
  });

  it('puts a copy of each file named on the proposal, from the path the run sees', async () => {
    const { tool, context, save, copy } = using();

    await tool.call(
      context,
      ToolInputs.of({
        line: 'delivery',
        station: 'backlog',
        title: 'Match the mockup',
        attach: ['/workspace/.spotlight/attachments/att_mockup/mockup.png'],
      }),
    );

    const given = firstOf(
      itemAt(firstOf(save.mock.calls)?.[0].messages ?? [], 1)?.attachments ??
        [],
    );
    expect(given?.id.value).toBe('chat_1-1-0');
    expect(given?.name).toBe('mockup.png');
    expect(copy).toHaveBeenCalledWith(WorkspaceId.of('ws_1'), MOCKUP, given);
  });

  it('copies nothing for a run that no longer works the chat', async () => {
    const { tool, context, save, copy } = using();

    await expect(
      tool.call(
        { ...context, runId: RunId.of('run_old') },
        ToolInputs.of({
          line: 'delivery',
          station: 'backlog',
          title: 'Match the mockup',
          attach: ['att_mockup'],
        }),
      ),
    ).rejects.toThrow(InvalidChatTransitionError);
    expect(copy).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it('proposes nothing with a file that is not attached to the chat', async () => {
    const { tool, context, save, copy } = using();

    await expect(
      tool.call(
        context,
        ToolInputs.of({
          line: 'delivery',
          station: 'backlog',
          title: 'Match the mockup',
          attach: ['att_elsewhere'],
        }),
      ),
    ).rejects.toThrow(InvalidAttachmentError);
    expect(copy).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it('proposes nothing where the line or station is not one of the team’s', async () => {
    const { tool, context, save } = using();

    await expect(
      tool.call(
        context,
        ToolInputs.of({
          line: 'nowhere',
          station: 'backlog',
          title: 'Back off',
        }),
      ),
    ).rejects.toThrow(NowhereToProposeError);
    expect(save).not.toHaveBeenCalled();
  });
});

describe('ProposeTaskToolUse on a task', () => {
  const RUN = RunId.of('run_7');

  const working = (attachments: readonly Attachment[] = []) =>
    Task.add({
      line: LINE,
      at: StationId.of('station_3'),
      title: TaskTitle.of('Plan the retries'),
      rank: TaskRank.between(null, null),
      attachments,
      now: NOW,
      newId: () => 'task_plan',
    }).assignRun(RUN, LINE);

  const onTask = ({
    task = working(),
    others = [] as readonly Task[],
    stored = null as TaskProposalSet | null,
  } = {}) => {
    const save = vi.fn(async (_saved: TaskProposalSet) => undefined);
    const copy = vi.fn(async () => undefined);
    const tool = proposing({
      proposalSets: partial<TaskProposalSetRepository>({
        find: async () => stored,
        save,
      }),
      tasks: [task, ...others],
      copy,
    });
    const context: TaskToolContext = {
      kind: 'task',
      runId: RUN,
      workspaceId: WorkspaceId.of('ws_1'),
      taskId: task.id,
      stationId: StationId.of('station_3'),
      requester: null,
    };

    return { tool, context, save, copy, task };
  };

  it('keeps the proposal on the task for a person to decide on, and tells the run to carry on', async () => {
    const { tool, context, save } = onTask();

    const answer = await tool.call(
      context,
      ToolInputs.of({
        line: 'delivery',
        station: 'backlog',
        title: 'Back off exponentially',
      }),
    );

    const saved = firstOf(save.mock.calls)?.[0];
    expect(saved?.taskId.value).toBe('task_plan');
    expect(saved?.entryOf(1).runId.equals(RUN)).toBe(true);
    expect(saved?.entryOf(1).proposal.isOpen).toBe(true);
    expect(answer).toEqual({
      proposed: 'Back off exponentially',
      number: 1,
      line: 'delivery',
      station: 'backlog',
      next: expect.stringContaining('do not wait for it') as unknown,
    });
  });

  it('proposes nothing for a run that no longer works the task', async () => {
    const { tool, context, save, copy } = onTask({
      task: working([MOCKUP]),
    });

    await expect(
      tool.call(
        { ...context, runId: RunId.of('run_old') },
        ToolInputs.of({
          line: 'delivery',
          station: 'backlog',
          title: 'Back off',
          attach: ['att_mockup'],
        }),
      ),
    ).rejects.toThrow(InvalidTaskProposalError);
    expect(copy).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it('makes a proposal wait for the task that proposes it', async () => {
    const { tool, context, save, task } = onTask();

    const answer = await tool.call(
      context,
      ToolInputs.of({
        line: 'delivery',
        station: 'backlog',
        title: 'Follow up',
        'blocked-by': [task.id.value],
      }),
    );

    expect(
      firstOf(save.mock.calls)?.[0].entryOf(1).proposal.blockedByTasks,
    ).toEqual([task.id]);
    expect(answer).toMatchObject({ blockedBy: [task.id.value] });
  });

  it.each([
    [
      'a task of another team',
      () =>
        existing('Theirs', {
          line: OTHER_TEAM,
          stationId: StationId.of('station_9'),
        }),
    ],
    [
      'a completed task',
      () =>
        existing('Done').moveTo(
          LINE,
          StationId.of('station_2'),
          TaskRank.of('i'),
          {
            line: LINE,
            body: TaskNoteBody.of('Done.'),
            at: NOW,
            voice: Voice.station(),
          },
          { mover: UserId.of('user_1') },
        ),
    ],
  ])('proposes nothing that waits for %s', async (_, other) => {
    const blocker = other();
    const { tool, context, save } = onTask({ others: [blocker] });

    await expect(
      tool.call(
        context,
        ToolInputs.of({
          line: 'delivery',
          station: 'backlog',
          title: 'Follow up',
          'blocked-by': [blocker.id.value],
        }),
      ),
    ).rejects.toThrow(InvalidTaskBlockerError);
    expect(save).not.toHaveBeenCalled();
  });

  it('proposes nothing at a line of another team', async () => {
    const { tool, context, save } = onTask();

    await expect(
      tool.call(
        context,
        ToolInputs.of({
          line: 'elsewhere',
          station: 'backlog',
          title: 'Follow up',
        }),
      ),
    ).rejects.toThrow(NowhereToProposeError);
    expect(save).not.toHaveBeenCalled();
  });

  it('copies each file of the task named on the proposal, under a name of its own', async () => {
    const { tool, context, save, copy } = onTask({ task: working([MOCKUP]) });

    await tool.call(
      context,
      ToolInputs.of({
        line: 'delivery',
        station: 'backlog',
        title: 'Match the mockup',
        attach: ['/workspace/.spotlight/attachments/att_mockup/mockup.png'],
      }),
    );

    const given = firstOf(
      firstOf(save.mock.calls)?.[0].entryOf(1).attachments ?? [],
    );
    expect(given?.id.value).toBe('copy_1-0');
    expect(copy).toHaveBeenCalledWith(WorkspaceId.of('ws_1'), MOCKUP, given);
  });

  it('proposes nothing with a file that is not attached to the task', async () => {
    const { tool, context, save, copy } = onTask();

    await expect(
      tool.call(
        context,
        ToolInputs.of({
          line: 'delivery',
          station: 'backlog',
          title: 'Match the mockup',
          attach: ['att_mockup'],
        }),
      ),
    ).rejects.toThrow(InvalidAttachmentError);
    expect(copy).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it('proposes again on the proposals as they now are when another change came first, copying its files once', async () => {
    const { tool, context, save, copy } = onTask({ task: working([MOCKUP]) });
    save.mockRejectedValueOnce(
      new TaskProposalVersionConflictError('task_plan'),
    );

    const answer = await tool.call(
      context,
      ToolInputs.of({
        line: 'delivery',
        station: 'backlog',
        title: 'Back off',
        attach: ['att_mockup'],
      }),
    );

    expect(save).toHaveBeenCalledTimes(2);
    expect(copy).toHaveBeenCalledTimes(1);
    expect(
      itemAt(save.mock.calls, 1)?.[0]
        .entryOf(1)
        .attachments.map((each) => each.id.value),
    ).toEqual(['copy_1-0']);
    expect(answer).toMatchObject({ number: 1 });
  });
});

describe('TaskRunProposer.proposeRest (R8-11)', () => {
  const RUN = RunId.of('run_7');
  const PR = 'https://github.com/acme/widgets/pull/188';
  let next = 0;
  const DELIVERY = deliveryLineOf({
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    harness: HarnessId.of('claude-code'),
    newId: () => `rest_${(next += 1)}`,
  });
  const stationKeyed = (key: string): StationId => {
    const station = DELIVERY.stationKeyed(StationKey.of(key));

    if (!station) {
      throw new Error(`the delivery line has a ${key} station`);
    }

    return station.id;
  };
  const CODE_REVIEW = stationKeyed('code-review');
  const task = Task.add({
    line: DELIVERY,
    at: CODE_REVIEW,
    title: TaskTitle.of('Show times in the EU zones'),
    rank: TaskRank.between(null, null),
    now: NOW,
    newId: () => 'task_tz',
  }).assignRun(RUN, DELIVERY);
  const context: TaskToolContext = {
    kind: 'task',
    runId: RUN,
    workspaceId: WorkspaceId.of('ws_1'),
    taskId: task.id,
    stationId: CODE_REVIEW,
    requester: null,
  };

  const proposer = (stored: TaskProposalSet | null = null) => {
    const save = vi.fn(async (_saved: TaskProposalSet) => undefined);
    const tasks = partial<TaskRepository>({
      find: async () => task,
      blockersAmong: async () => [task],
    });

    return {
      save,
      proposer: new TaskRunProposer(
        partial<TaskProposalSetRepository>({ find: async () => stored, save }),
        partial<LineMapsPort>({ findByStation: async () => DELIVERY }),
        tasks,
        new AttachmentCopies(partial<AttachmentStorePort>({})),
        { generate: () => 'copy_1' },
        partial<ClockPort>({ now: () => NOW }),
      ),
    };
  };

  it("proposes the rest at the line's first agent station, not at the station that opened the pull request, blocked by the task", async () => {
    const { proposer: rests, save } = proposer();

    await expect(
      rests.proposeRest(context, {
        title: TaskTitle.of('CLI: --tz and TIDEPOOL_TZ'),
        pullRequest: PR,
      }),
    ).resolves.toBe(1);

    const entry = firstOf(save.mock.calls)?.[0].entryOf(1);
    expect(entry?.runId).toEqual(RUN);
    expect(entry?.proposal.title.value).toBe('CLI: --tz and TIDEPOOL_TZ');
    expect(entry?.proposal.placement.stationId).toEqual(stationKeyed('triage'));
    expect(entry?.proposal.blockedByTasks).toEqual([task.id]);
    expect(entry?.proposal.description?.value).toBe(
      `The rest of “Show times in the EU zones”, which ${PR} did only part of.`,
    );
  });

  it('proposes the same rest once, however often the pull request is changed', async () => {
    const first = proposer();
    await first.proposer.proposeRest(context, {
      title: TaskTitle.of('CLI: --tz'),
      pullRequest: PR,
    });
    const stored = firstOf(first.save.mock.calls)?.[0] ?? null;
    const again = proposer(stored);

    await expect(
      again.proposer.proposeRest(context, {
        title: TaskTitle.of('CLI: --tz'),
        pullRequest: PR,
      }),
    ).resolves.toBe(1);
    expect(again.save).not.toHaveBeenCalled();
  });

  it('proposes nothing again for a rest a person already dismissed', async () => {
    const first = proposer();
    await first.proposer.proposeRest(context, {
      title: TaskTitle.of('CLI: --tz'),
      pullRequest: PR,
    });
    const dismissed =
      firstOf(first.save.mock.calls)?.[0].dismiss(1, NOW) ?? null;
    const again = proposer(dismissed);

    await expect(
      again.proposer.proposeRest(context, {
        title: TaskTitle.of('CLI: --tz'),
        pullRequest: PR,
      }),
    ).resolves.toBe(1);
    expect(again.save).not.toHaveBeenCalled();
  });

  it('answers a run that no longer works the task with a refusal, even for a rest already proposed', async () => {
    const first = proposer();
    await first.proposer.proposeRest(context, {
      title: TaskTitle.of('CLI: --tz'),
      pullRequest: PR,
    });
    const stale = proposer(firstOf(first.save.mock.calls)?.[0] ?? null);

    await expect(
      stale.proposer.proposeRest(
        { ...context, runId: RunId.of('run_old') },
        { title: TaskTitle.of('CLI: --tz'), pullRequest: PR },
      ),
    ).rejects.toThrow(InvalidTaskProposalError);
  });

  it('proposes nothing for a run that no longer works the task', async () => {
    const { proposer: rests, save } = proposer();

    await expect(
      rests.proposeRest(
        { ...context, runId: RunId.of('run_old') },
        { title: TaskTitle.of('CLI: --tz'), pullRequest: PR },
      ),
    ).rejects.toThrow(InvalidTaskProposalError);
    expect(save).not.toHaveBeenCalled();
  });
});
