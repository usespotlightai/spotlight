import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { AnswerConversationCommand } from '@work/application/commands/answer-conversation.command';
import { AnswerConversationHandler } from '@work/application/commands/handlers/answer-conversation.handler';
import type { AttachmentStorePort } from '@work/application/ports/attachment-store.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { processedEventsInMemory } from '@work/application/ports/processed-events.fake-spec';
import type { TaskPlacementsPort } from '@work/application/ports/task-placements.port';
import { AgentTags } from '@work/application/services/agent-tags.service';
import { ConversationLoader } from '@work/application/services/conversation-loader.service';
import type { TaskDispatching } from '@work/application/services/dispatch-task.service';
import { DraftSending } from '@work/application/services/draft-sending.service';
import { FilesLoader } from '@work/application/services/files-loader.service';
import { workAccessSeeing } from '@work/application/services/work-access.fake-spec';
import type { WorkAccess } from '@work/application/services/work-access.service';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskAnswered } from '@work/domain/events/task-answered.event';
import { TeamMembershipRequiredError } from '@work/domain/exceptions/team-membership-required.error';
import { UnknownCoAuthorError } from '@work/domain/exceptions/unknown-co-author.error';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { ApprovalNeeded } from '@work/domain/value-objects/approval-needed.vo';
import { ApprovalSubject } from '@work/domain/value-objects/approval-subject.vo';
import type { AttachmentId } from '@work/domain/value-objects/attachment-id.vo';
import { Attachment } from '@work/domain/value-objects/attachment.vo';
import { HoldId } from '@work/domain/value-objects/hold-id.vo';
import {
  lineMapOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { everybodyActs } from '@work/domain/value-objects/team-actors.fake-spec';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { ToolCall } from '@work/domain/value-objects/tool-call.vo';
import { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const MEMBER = TeamStanding.of({
  seesTeam: true,
  actsOnTeam: true,
  memberOfTeam: true,
});

const NOW = new Date('2026-08-29T12:00:00.000Z');
const clock: ClockPort = { now: () => NOW, sleep: async () => {} };
const transaction: TransactionPort = { inTransaction: async (work) => work() };

const line = () =>
  lineMapOf({
    id: LineId.of('line_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    key: LineKey.of('default'),
    name: LineName.of('Default'),
    stations: [
      stationOf({
        id: StationId.of('station_0'),
        key: StationKey.of('backlog'),
        name: StationName.of('Backlog'),
        position: 0,
        color: '#a3a8b0',
        kind: 'backlog',
      }),
      stationOf({
        id: StationId.of('station_1'),
        key: StationKey.of('triage'),
        name: StationName.of('Triage'),
        position: 1,
        color: '#a3a8b0',
        harness: HarnessId.of('dev'),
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

const waiting = () =>
  Task.add({
    line: line(),
    at: StationId.of('station_1'),
    title: TaskTitle.of('Fix the queue'),
    rank: TaskRank.of('i'),
    createdBy: UserId.of('user_1'),
    now: NOW,
    newId: () => 'task_1',
  }).askedAbout(
    {
      voice: Voice.station(),
      line: null,
      body: TaskNoteBody.of('Which queue should I drain?'),
      at: NOW,
    },
    null,
  );

const NEEDS_APPROVAL = ApprovalNeeded.of(
  'linear.comment',
  'It posts publicly, under the team’s name.',
);

const asking = () =>
  Task.add({
    line: line(),
    at: StationId.of('station_1'),
    title: TaskTitle.of('Fix the queue'),
    rank: TaskRank.of('i'),
    createdBy: UserId.of('user_1'),
    now: NOW,
    newId: () => 'task_1',
  })
    .assignRun(RunId.of('run_1'), line())
    .clearFor(
      ApprovalSubject.toolCall(
        ToolCall.of(
          Tool.of('linear.comment'),
          ToolInputs.of({ issue: 'ENG-12', body: 'Fixed.' }),
        ),
      ),
      NEEDS_APPROVAL,
      {
        voice: Voice.station(RunId.of('run_1')),
        line: null,
        body: TaskNoteBody.of('Approve linear.comment?'),
        at: NOW,
      },
      RunId.of('run_1'),
      null,
    ).task;

const TURN = RunId.of('run_turn');

const askingInATurn = () =>
  Task.add({
    line: line(),
    at: StationId.of('station_1'),
    title: TaskTitle.of('Fix the queue'),
    rank: TaskRank.of('i'),
    createdBy: UserId.of('user_1'),
    now: NOW,
    newId: () => 'task_1',
  })
    .assignRun(RunId.of('run_1'), line())
    .heldOnMessage(
      null,
      {
        id: HoldId.of('hold_1'),
        members: TeamMembers.of([UserId.of('user_1'), UserId.of('user_2')]),
        line: line(),
        currentRunStarted: true,
        at: NOW,
      },
      {
        line: line(),
        body: TaskNoteBody.of('Comment on the issue.'),
        at: NOW,
        voice: Voice.person(UserId.of('user_1')),
      },
      StationId.of('station_1'),
      { person: UserId.of('user_1'), team: MEMBER, actors: everybodyActs },
    )
    .assignRun(TURN, line())
    .clearFor(
      ApprovalSubject.toolCall(
        ToolCall.of(
          Tool.of('linear.comment'),
          ToolInputs.of({ issue: 'ENG-12', body: 'Fixed.' }),
        ),
      ),
      NEEDS_APPROVAL,
      {
        voice: Voice.station(TURN),
        line: null,
        body: TaskNoteBody.of('Approve linear.comment?'),
        at: NOW,
      },
      TURN,
      null,
    ).task;

let saved: Task | undefined;

const tasks = (found: Task) =>
  ({
    add: vi.fn(),
    save: vi.fn(async (each: Task) => {
      saved = each;
    }),
    find: vi.fn(async () => found),
    findUnchanging: vi.fn(),
    findToChange: vi.fn(),
    remove: vi.fn(),
    placementsAt: vi.fn(async () => []),
    findByCorrelation: vi.fn(async () => [found]),
    owningPullRequest: vi.fn(async () => null),
    reviewingPullRequest: vi.fn(async () => null),
    reviewsOf: vi.fn(async () => []),
    holdingMark: vi.fn(async () => []),
    settingUpFor: vi.fn(async () => null),
    settingUpIn: vi.fn(async () => []),
    settingUp: vi.fn(async () => []),
    withTurnAnsweredBetween: vi.fn(async () => []),
    withAgentAnswerDueBefore: vi.fn(),
    awaitingConnection: vi.fn(async () => []),
    waitingOnPullRequestsOpenedBefore: vi.fn(async () => []),
    pushedWithoutPullRequestBetween: vi.fn(async () => []),
    startingFrom: vi.fn(async () => []),
    linkedTo: vi.fn(async () => []),
    blockersAmong: vi.fn(async () => []),
    onBranch: vi.fn(async () => null),
  }) satisfies TaskRepository & TaskPlacementsPort;

const lines = () =>
  ({
    find: vi.fn(async () => line()),
    findByStation: vi.fn(async () => line()),
    ofWorkspace: vi.fn(async () => []),
    ofTeam: vi.fn(async () => []),
    candidate: vi.fn(),
  }) satisfies LineMapsPort;

const dispatch: TaskDispatching = {
  runIdFor: async () => RunId.of('run_2'),
};

const store = {
  grant: vi.fn(),
  uploadedByAnother: vi.fn(async () => false),
  received: vi.fn(async (_at, ids: readonly AttachmentId[]) =>
    ids.map((id) =>
      Attachment.of({
        id: id.value,
        name: 'queue.png',
        contentType: 'image/png',
        size: 4096,
      }),
    ),
  ),
  save: vi.fn(),
  stored: vi.fn(async () => true),
  taken: vi.fn(),
  copy: vi.fn(),
  link: vi.fn(),
  linkPending: vi.fn(),
  open: vi.fn(),
} satisfies AttachmentStorePort;

const files = new FilesLoader(store);

const sending = (access: WorkAccess) =>
  new DraftSending(
    access,
    {
      writers: async () => [UserId.of('user_2')],
      sent: async () => undefined,
    },
    partial<LoggerPort>({ warn: () => undefined }),
  );

const answer = (
  found: Task,
  command = new AnswerConversationCommand(
    'task_1:0',
    'user_1',
    'Cap it at 500.',
  ),
  access = workAccessSeeing(() => true),
  processed = processedEventsInMemory(),
) =>
  new AnswerConversationHandler(
    new ConversationLoader(tasks(found), lines(), access),
    tasks(found),
    dispatch,
    transaction,
    clock,
    files,
    sending(access),
    processed,
    new AgentTags({ ofTeam: async () => [] }, access),
  ).execute(command);

describe('AnswerConversation', () => {
  beforeEach(() => {
    saved = undefined;
  });

  it('adds the answer of the person to the trail, in their name', async () => {
    await answer(waiting());

    const last = saved?.notes[saved.notes.length - 1];
    expect(last?.body.value).toBe('Cap it at 500.');
    expect(last?.voice.author?.value).toBe('user_1');
    expect(last?.station?.value).toBe('Triage');
  });

  it('adds an answer with an id once, however often it arrives', async () => {
    const processed = processedEventsInMemory();
    const command = new AnswerConversationCommand(
      'task_1:0',
      'user_1',
      'Cap it at 500.',
      [],
      null,
      null,
      [],
      null,
      null,
      'message_1',
    );

    await answer(waiting(), command, undefined, processed);
    expect(saved).toBeDefined();

    saved = undefined;
    await answer(waiting(), command, undefined, processed);
    expect(saved).toBeUndefined();
  });

  it('refuses an answer when somebody else wrote after what the person saw', async () => {
    await expect(
      answer(
        waiting(),
        new AnswerConversationCommand(
          'task_1:0',
          'user_1',
          'Cap it at 500.',
          [],
          null,
          null,
          [],
          null,
          null,
          null,
          -1,
        ),
      ),
    ).rejects.toMatchObject({ kind: 'conflict' });
    expect(saved).toBeUndefined();
  });

  it('names the people who wrote the answer with the person it was put to', async () => {
    await answer(
      waiting(),
      new AnswerConversationCommand(
        'task_1:0',
        'user_1',
        'Cap it at 500.',
        [],
        null,
        null,
        ['user_2'],
      ),
    );

    const last = saved?.notes[saved.notes.length - 1];
    expect(last?.voice.coAuthors.map((each) => each.value)).toEqual(['user_2']);
  });

  it('refuses the person it was put to once they are no longer on the team, saving nothing', async () => {
    await expect(
      answer(
        waiting(),
        undefined,
        workAccessSeeing(() => true, { onTeam: () => false }),
      ),
    ).rejects.toMatchObject({
      refusal: expect.any(TeamMembershipRequiredError) as unknown,
    });
    expect(saved).toBeUndefined();
  });

  it('names no co-author who is not on the team', async () => {
    await expect(
      answer(
        waiting(),
        new AnswerConversationCommand(
          'task_1:0',
          'user_1',
          'Cap it at 500.',
          [],
          null,
          null,
          ['user_2'],
        ),
        workAccessSeeing(() => true, {
          onTeam: (_, viewer) => viewer.value === 'user_1',
        }),
      ),
    ).rejects.toMatchObject({
      refusal: expect.any(UnknownCoAuthorError) as unknown,
    });
    expect(saved).toBeUndefined();
  });

  it('takes files alone as an answer, naming them in the trail', async () => {
    await answer(
      waiting(),
      new AnswerConversationCommand('task_1:0', 'user_1', '  ', ['file_1']),
    );

    const last = saved?.notes[saved.notes.length - 1];
    expect(last?.body.value).toBe('Attached queue.png.');
    expect(last?.attachments.map((each) => each.id.value)).toEqual(['file_1']);
    expect(store.taken).toHaveBeenCalledWith(
      saved?.workspaceId,
      last?.attachments,
    );
  });

  it('stops the task waiting and puts it back to work', async () => {
    await answer(waiting());

    expect(saved?.awaitingReview).toBe(false);
    expect(saved?.currentRunId).toEqual(RunId.of('run_2'));
  });

  it('starts nothing where a run is already working it', async () => {
    await answer(
      Task.rehydrate({ ...waiting(), currentRunId: RunId.of('run_1') }),
    );

    expect(saved?.currentRunId).toEqual(RunId.of('run_1'));
  });

  it('does not answer a task nobody was asked about', async () => {
    const untouched = Task.add({
      line: line(),
      at: StationId.of('station_1'),
      title: TaskTitle.of('Fix the queue'),
      rank: TaskRank.of('i'),
      createdBy: UserId.of('user_1'),
      now: NOW,
      newId: () => 'task_1',
    });

    await expect(answer(untouched)).rejects.toThrow('is not waiting on anyone');
    expect(saved).toBeUndefined();
  });

  it('grants the approval a person gives, leaving the task to the run that asked', async () => {
    await answer(
      asking(),
      new AnswerConversationCommand('task_1:0', 'user_1', '', [], 'approved'),
    );

    const decided = saved?.notes.find((note) => note.approval)?.approval;
    expect(decided?.status).toBe('approved');
    expect(decided?.decided?.by.value).toBe('user_1');
    expect(saved?.notes[saved.notes.length - 1]?.body.value).toBe('Approved.');
    expect(saved?.currentRunId).toEqual(RunId.of('run_1'));
  });

  it('grants the approval a teammate gives in a turn of a task someone else put on hold', async () => {
    const team = workAccessSeeing(() => true, {
      members: [UserId.of('user_1'), UserId.of('user_2')],
    });
    const held = askingInATurn().pendingConversation;

    await answer(
      askingInATurn(),
      new AnswerConversationCommand(
        `task_1:${held?.from.value ?? 0}`,
        'user_2',
        '',
        [],
        'approved',
      ),
      team,
    );

    const decided = saved?.notes.find((note) => note.approval)?.approval;
    expect(decided?.decided?.by.value).toBe('user_2');
    expect(saved?.assignee?.value).toBe('user_1');
    expect(saved?.currentRunId).toEqual(TURN);
  });

  it('grants the approval of a person who acts on the team’s tasks without joining the team, in a turn of a task on hold', async () => {
    const held = askingInATurn().pendingConversation;

    await answer(
      askingInATurn(),
      new AnswerConversationCommand(
        `task_1:${held?.from.value ?? 0}`,
        'user_9',
        '',
        [],
        'approved',
      ),
      workAccessSeeing(() => true, { members: [UserId.of('user_1')] }),
    );

    expect(
      saved?.notes.find((note) => note.approval)?.approval?.decided?.by.value,
    ).toBe('user_9');
  });

  it('refuses a person who only sees the team in a turn of a task on hold, as not on the team, saving nothing', async () => {
    const held = askingInATurn().pendingConversation;

    await expect(
      answer(
        askingInATurn(),
        new AnswerConversationCommand(
          `task_1:${held?.from.value ?? 0}`,
          'user_9',
          '',
          [],
          'approved',
        ),
        workAccessSeeing(() => true, {
          members: [UserId.of('user_1')],
          onTeam: (_, viewer) => viewer.value !== 'user_9',
        }),
      ),
    ).rejects.toMatchObject({ kind: 'not-allowed' });
    expect(saved).toBeUndefined();
  });

  it('decides the ask the person saw, and refuses one the conversation has moved past', async () => {
    const task = asking();
    const at = task.openAsk?.position.value ?? 0;
    const deciding = (ask: number) =>
      new AnswerConversationCommand(
        'task_1:0',
        'user_1',
        '',
        [],
        'approved',
        null,
        [],
        null,
        ask,
      );

    await expect(answer(task, deciding(at + 1))).rejects.toMatchObject({
      kind: 'conflict',
    });
    expect(saved).toBeUndefined();

    await answer(task, deciding(at));

    expect(saved?.openAsk?.approval?.status).toBe('approved');
  });

  it('lets the person an ask names approve it when nobody is assigned, though they have not joined the team', async () => {
    const asked = Task.add({
      line: line(),
      at: StationId.of('station_1'),
      title: TaskTitle.of('Fix the queue'),
      rank: TaskRank.of('i'),
      createdBy: UserId.of('user_1'),
      now: NOW,
      newId: () => 'task_1',
    })
      .assignRun(RunId.of('run_1'), line())
      .clearFor(
        ApprovalSubject.toolCall(
          ToolCall.of(Tool.of('linear.comment'), ToolInputs.of({ body: 'x' })),
        ),
        ApprovalNeeded.of(
          'linear.comment',
          'It posts publicly.',
          UserId.of('user_2'),
        ),
        {
          voice: Voice.station(RunId.of('run_1')),
          line: null,
          body: TaskNoteBody.of('Approve linear.comment?'),
          at: NOW,
        },
        RunId.of('run_1'),
        null,
      )
      .task.unassign();

    await answer(
      asked,
      new AnswerConversationCommand(
        `task_1:${asked.openConversation?.from.value ?? 0}`,
        'user_2',
        '',
        [],
        'approved',
      ),
      workAccessSeeing(() => true, { members: [UserId.of('user_1')] }),
    );

    expect(saved?.openAsk?.approval?.status).toBe('approved');
    expect(saved?.assignee).toBeNull();
  });

  it('grants it with the person’s changes, telling the agent what it runs with instead', async () => {
    await answer(
      asking(),
      new AnswerConversationCommand('task_1:0', 'user_1', '', [], 'approved', {
        issue: 'ENG-12',
        body: 'Fixed in #41.',
      }),
    );

    const decided = saved?.notes.find((note) => note.approval)?.approval;
    expect(decided?.edited?.inputs.values).toEqual({
      issue: 'ENG-12',
      body: 'Fixed in #41.',
    });
    expect(saved?.notes[saved.notes.length - 1]?.body.value).toBe(
      [
        'Approved.',
        'I changed what it runs with. Call it again as before and it runs with these instead:',
        'body: `Fixed in #41.`',
        'issue: `ENG-12`',
      ].join('\n\n'),
    );
  });

  it('tells the agent what changed after the person’s own words', async () => {
    await answer(
      asking(),
      new AnswerConversationCommand(
        'task_1:0',
        'user_1',
        'Mention the PR.',
        [],
        'approved',
        { issue: 'ENG-12', body: 'Fixed in #41.' },
      ),
    );

    expect(saved?.notes[saved.notes.length - 1]?.body.value).toMatch(
      /^Mention the PR\.\n\nI changed what it runs with\./,
    );
  });

  it('rejects changes to a dismissed request, saving nothing', async () => {
    await expect(
      answer(
        asking(),
        new AnswerConversationCommand(
          'task_1:0',
          'user_1',
          '',
          [],
          'dismissed',
          {
            issue: 'ENG-12',
            body: 'Fixed in #41.',
          },
        ),
      ),
    ).rejects.toThrow(/You can’t run a dismissed request with changes/);
    expect(saved).toBeUndefined();
  });

  it('says plainly it was approved where the changes left it as it was', async () => {
    await answer(
      asking(),
      new AnswerConversationCommand('task_1:0', 'user_1', '', [], 'approved', {
        issue: 'ENG-12',
        body: 'Fixed.',
      }),
    );

    expect(saved?.notes[saved.notes.length - 1]?.body.value).toBe('Approved.');
  });

  it('tells the agent it was dismissed where the person gave no reason', async () => {
    await answer(
      asking(),
      new AnswerConversationCommand('task_1:0', 'user_1', '', [], 'dismissed'),
    );

    expect(saved?.notes[saved.notes.length - 1]?.body.value).toBe('Dismissed.');
  });

  it('records a dismissal in the person’s own words', async () => {
    await answer(
      asking(),
      new AnswerConversationCommand(
        'task_1:0',
        'user_1',
        'Not before the release.',
        [],
        'dismissed',
      ),
    );

    expect(saved?.notes.find((note) => note.approval)?.approval?.status).toBe(
      'dismissed',
    );
    expect(saved?.notes[saved.notes.length - 1]?.body.value).toBe(
      'Not before the release.',
    );
  });

  it('takes words alone like any answer, leaving the tool call undecided', async () => {
    await answer(
      asking(),
      new AnswerConversationCommand(
        'task_1:0',
        'user_1',
        'Mention the ticket too.',
      ),
    );

    expect(saved?.notes.find((note) => note.approval)?.approval?.status).toBe(
      'pending',
    );
    expect(saved?.notes[saved.notes.length - 1]?.body.value).toBe(
      'Mention the ticket too.',
    );
    expect(saved?.currentRunId).toEqual(RunId.of('run_1'));
  });

  describe('answering a run that waits for the person', () => {
    it('says the task was answered for its run, leaving the answer for that run to be given', async () => {
      await answer(asking());

      expect(saved?.currentRunId).toEqual(RunId.of('run_1'));
      expect(saved?.unacknowledged.map((each) => each.body.value)).toEqual([
        'Cap it at 500.',
      ]);
      expect(saved?.pullEvents()).toContainEqual(
        new TaskAnswered(
          TaskId.of('task_1'),
          WorkspaceId.of('ws_1'),
          RunId.of('run_1'),
          null,
          null,
        ),
      );
    });

    it('hands the answer to a new run in its briefing, so the run never gets it twice', async () => {
      await answer(waiting());

      expect(saved?.unacknowledged).toEqual([]);
      expect(
        saved?.pullEvents().some((each) => each instanceof TaskAnswered),
      ).toBe(false);
    });
  });

  it('rejects a decision where nothing was put up to be approved', async () => {
    await expect(
      answer(
        waiting(),
        new AnswerConversationCommand('task_1:0', 'user_1', '', [], 'approved'),
      ),
    ).rejects.toMatchObject({ kind: 'conflict' });
  });
});
