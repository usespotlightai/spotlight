import { itemAt } from '@shared-kernel/domain/item-at';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import {
  START,
  TEAM_ID,
  PEOPLE,
  TEAM,
  actingAs,
  LINEAR,
  LINE,
  stationAt,
  askingApproval,
  connectionOf,
  openFrom,
  opened,
  loadable,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { InvalidApprovalAnswerError } from '@work/domain/exceptions/invalid-approval-answer.error';
import { NotOnTheTeamAskedError } from '@work/domain/exceptions/not-on-the-team-asked.error';
import { ApprovalSubject } from '@work/domain/value-objects/approval-subject.vo';
import { HoldId } from '@work/domain/value-objects/hold-id.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { everybodyActs } from '@work/domain/value-objects/team-actors.fake-spec';
import { TeamActors } from '@work/domain/value-objects/team-actors.vo';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { ToolCall } from '@work/domain/value-objects/tool-call.vo';
import { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { describe, expect, it } from 'vitest';

describe('a question for somebody who cannot act on the team', () => {
  const without = TeamActors.of([PEOPLE.maya, PEOPLE.ola]);
  const asked = (): Task =>
    opened('spec').askedAbout(
      {
        line: LINE,
        body: TaskNoteBody.of('Which queue should I drain?'),
        at: START,
        voice: Voice.station(),
      },
      null,
    );
  const answeredBy = (person: UserId, task = asked()): Task =>
    task.answerAs({ ...actingAs(person), actors: without }, openFrom(task), {
      line: LINE,
      body: TaskNoteBody.of('The upload queue.'),
      at: START,
      voice: Voice.person(person),
    });

  it('gives the task to the colleague who answers for somebody who cannot act on the team', () => {
    const answered = answeredBy(PEOPLE.maya);

    expect(answered.awaitingReview).toBe(false);
    expect(answered.assignee).toEqual(PEOPLE.maya);
    expect(loadable(answered)).toBe(true);
  });

  const heardFromOutside = (
    task: Task,
    voice = Voice.world(PEOPLE.maya),
  ): Task | null =>
    task.reactTo(
      {
        kind: 'answers',
        to: openFrom(task),
        aside: null,
        line: LINE,
        body: TaskNoteBody.of('The upload queue.'),
        anchor: null,
      },
      {
        at: START,
        voice,
        fromOutside: false,
        members: TEAM,
        actors: without,
        attachments: [],
        ranksAtDestination: [],
      },
    );

  it('gives the task to the colleague who answers from outside, and leaves it with who holds it while it is on hold', () => {
    const turn = RunId.of('run_turn');
    const held = opened('implementation')
      .assignRun(RunId.of('run_line'), LINE)
      .heldOnMessage(
        null,
        {
          id: HoldId.of('hold_1'),
          members: TEAM,
          line: LINE,
          currentRunStarted: true,
          at: START,
        },
        {
          line: LINE,
          body: TaskNoteBody.of('Use a bounded queue.'),
          at: START,
          voice: Voice.person(PEOPLE.leon),
        },
        stationAt('implementation').id,
        actingAs(PEOPLE.leon),
      )
      .assignRun(turn, LINE)
      .putToAPerson(turn, {
        line: LINE,
        body: TaskNoteBody.of('Which queue should I drain?'),
        at: START,
        voice: Voice.station(turn),
      });
    // What the world says is kept beside the held work. What a person says in their own voice answers it.
    const kept = heardFromOutside(held);
    const answered = heardFromOutside(held, Voice.person(PEOPLE.maya));

    expect(heardFromOutside(asked())?.assignee).toEqual(PEOPLE.maya);
    expect([kept?.awaitingReview, answered?.awaitingReview]).toEqual([
      true,
      false,
    ]);

    for (const heard of [kept, answered]) {
      expect(itemAt(heard?.notes ?? [], held.notes.length)?.body.value).toBe(
        'The upload queue.',
      );
      expect(heard?.onHold).toBe(true);
      expect(heard?.assignee).toEqual(PEOPLE.leon);
      expect(heard && loadable(heard)).toBe(true);
    }
  });

  it('tells an admin off the team that it is for the team, not for the assignee', () => {
    expect(() => answeredBy(PEOPLE.ola)).toThrow(NotOnTheTeamAskedError);
  });
});

describe('a task held by one person whose turn asks another person', () => {
  const heldByMaya = (): Task =>
    opened('implementation')
      .assignRun(RunId.of('run_line'), LINE)
      .heldOnMessage(
        null,
        {
          id: HoldId.of('hold_1'),
          members: TEAM,
          line: LINE,
          currentRunStarted: true,
          at: START,
        },
        {
          line: LINE,
          body: TaskNoteBody.of('Use a bounded queue.'),
          at: START,
          voice: Voice.person(PEOPLE.maya),
        },
        stationAt('implementation').id,
        actingAs(PEOPLE.maya),
      )
      .assignRun(RunId.of('run_turn'), LINE);

  it('stays loadable when the turn asks the person who opened the task to connect', () => {
    const asked = heldByMaya().askToConnect(
      RunId.of('run_turn'),
      {
        line: LINE,
        body: TaskNoteBody.of('Connect Linear.'),
        at: START,
        voice: Voice.station(RunId.of('run_turn')),
      },
      connectionOf(PEOPLE.leon),
    ).task;

    expect(loadable(asked)).toBe(true);
  });

  it('stays loadable when the turn asks that person to approve a tool call', () => {
    const asked = askingApproval(
      heldByMaya(),
      RunId.of('run_turn'),
      PEOPLE.leon,
      START,
    );

    expect(loadable(asked)).toBe(true);
  });

  it('shows the ask to the person it names, and only while it is open', () => {
    const asked = askingApproval(
      heldByMaya(),
      RunId.of('run_turn'),
      PEOPLE.leon,
      START,
    );
    const approved = asked.answerAs(
      actingAs(PEOPLE.leon),
      openFrom(asked),
      {
        line: LINE,
        body: TaskNoteBody.of('Go ahead.'),
        at: START,
        voice: Voice.person(PEOPLE.leon),
      },
      'approved',
    );

    expect(
      asked.conversationStandingOf({
        person: PEOPLE.leon,
        team: TeamStanding.of({
          seesTeam: true,
          actsOnTeam: true,
          memberOfTeam: true,
        }),
        actors: everybodyActs,
      }),
    ).toBe('asked');
    expect(
      asked.conversationStandingOf({
        person: PEOPLE.maya,
        team: TeamStanding.of({
          seesTeam: true,
          actsOnTeam: true,
          memberOfTeam: true,
        }),
        actors: everybodyActs,
      }),
    ).toBe('assignee');
    expect(
      approved.conversationStandingOf({
        person: PEOPLE.leon,
        team: TeamStanding.of({
          seesTeam: true,
          actsOnTeam: true,
          memberOfTeam: true,
        }),
        actors: everybodyActs,
      }),
    ).toBe('following');
  });

  it('lets the person asked connect, and stays with its holder', () => {
    const connected = heldByMaya()
      .askToConnect(
        RunId.of('run_turn'),
        {
          line: LINE,
          body: TaskNoteBody.of('Connect Linear.'),
          at: START,
          voice: Voice.station(RunId.of('run_turn')),
        },
        connectionOf(PEOPLE.leon),
      )
      .task.connectionMade(TEAM_ID, LINEAR, PEOPLE.leon, {
        line: LINE,
        at: START,
      });

    expect(connected?.assignee).toEqual(PEOPLE.maya);
    expect(connected && loadable(connected)).toBe(true);
  });

  it('lets the person asked approve the tool call, and stays with its holder', () => {
    const asked = askingApproval(
      heldByMaya(),
      RunId.of('run_turn'),
      PEOPLE.leon,
      START,
    );
    const approved = asked.answerAs(
      actingAs(PEOPLE.leon),
      openFrom(asked),
      {
        line: LINE,
        body: TaskNoteBody.of('Go ahead.'),
        at: START,
        voice: Voice.person(PEOPLE.leon),
      },
      'approved',
    );
    const approval = approved.approvalFor(
      ApprovalSubject.toolCall(
        ToolCall.of(Tool.of('linear.comment'), ToolInputs.of({ body: 'x' })),
      ),
    )?.approval;

    expect(approval?.grantedFor(PEOPLE.leon)).toBe(true);
    expect(approved.assignee).toEqual(PEOPLE.maya);
    expect(loadable(approved)).toBe(true);
  });

  it('takes a further answer from a person on the team once the person asked has decided, and stays with its holder', () => {
    const asked = askingApproval(
      heldByMaya(),
      RunId.of('run_turn'),
      PEOPLE.leon,
      START,
    );
    const words = {
      line: LINE,
      body: TaskNoteBody.of('Also drain the queue.'),
      at: START,
      voice: Voice.person(PEOPLE.leon),
    };
    const approved = asked.answerAs(
      actingAs(PEOPLE.leon),
      openFrom(asked),
      { ...words, body: TaskNoteBody.of('Go ahead.') },
      'approved',
    );

    const answered = approved.answerAs(
      actingAs(PEOPLE.leon),
      openFrom(approved),
      words,
    );

    expect(answered.assignee).toEqual(PEOPLE.maya);
    expect(loadable(answered)).toBe(true);
  });

  it('leaves the decision to the person the ask names, though a person on the team drives the task', () => {
    const asked = askingApproval(
      heldByMaya(),
      RunId.of('run_turn'),
      PEOPLE.maya,
      START,
    );

    expect(() =>
      asked.answerAs(
        actingAs(PEOPLE.leon),
        openFrom(asked),
        {
          line: LINE,
          body: TaskNoteBody.of('Go ahead.'),
          at: START,
          voice: Voice.person(PEOPLE.leon),
        },
        'approved',
      ),
    ).toThrow(InvalidApprovalAnswerError);
  });

  it('takes a further answer from a person on the team once the person asked has connected, and stays with its holder', () => {
    const asked = heldByMaya().askToConnect(
      RunId.of('run_turn'),
      {
        line: LINE,
        body: TaskNoteBody.of('Connect Linear.'),
        at: START,
        voice: Voice.station(RunId.of('run_turn')),
      },
      connectionOf(PEOPLE.leon),
    ).task;
    const connected = asked.connectionMade(TEAM_ID, LINEAR, PEOPLE.leon, {
      line: LINE,
      at: START,
    });

    if (!connected?.openConversation) {
      throw new Error('the connection closed the conversation');
    }

    const answered = connected.answerAs(
      actingAs(PEOPLE.leon),
      openFrom(connected),
      {
        line: LINE,
        body: TaskNoteBody.of('Done.'),
        at: START,
        voice: Voice.person(PEOPLE.leon),
      },
    );

    expect(answered.assignee).toEqual(PEOPLE.maya);
    expect(loadable(answered)).toBe(true);
  });

  it('lets the person asked still approve after the task moves to someone else, when it is not on hold', () => {
    const asked = askingApproval(
      opened('implementation').assignRun(RunId.of('run_turn'), LINE),
      RunId.of('run_turn'),
      PEOPLE.leon,
      START,
    );
    const moved = asked.assign(PEOPLE.maya, TEAM);
    const approved = moved.answerAs(
      actingAs(PEOPLE.leon),
      openFrom(moved),
      {
        line: LINE,
        body: TaskNoteBody.of('Go ahead.'),
        at: START,
        voice: Voice.person(PEOPLE.leon),
      },
      'approved',
    );

    expect(asked.assignee).toEqual(PEOPLE.leon);
    expect(
      moved.conversationStandingOf({
        person: PEOPLE.leon,
        team: TeamStanding.of({
          seesTeam: true,
          actsOnTeam: true,
          memberOfTeam: true,
        }),
        actors: everybodyActs,
      }),
    ).toBe('asked');
    expect(approved.assignee).toEqual(PEOPLE.maya);
    expect(loadable(approved)).toBe(true);
  });
});

describe('a turn that asks again after a question was answered in words', () => {
  const run = RunId.of('run_turn');
  const said = (body: string, voice: Voice) => ({
    line: LINE,
    body: TaskNoteBody.of(body),
    at: START,
    voice,
  });
  const answeredInWords = (task: Task, by: UserId): Task => {
    const asked = task.putToAPerson(
      run,
      said('Which queue?', Voice.station(run)),
    );

    return asked.answerAs(
      actingAs(by),
      openFrom(asked),
      said('The main one.', Voice.person(by)),
    );
  };
  const held = (): Task =>
    answeredInWords(
      opened('implementation')
        .assignRun(RunId.of('run_line'), LINE)
        .heldOnMessage(
          null,
          {
            id: HoldId.of('hold_1'),
            members: TEAM,
            line: LINE,
            currentRunStarted: true,
            at: START,
          },
          said('Use a bounded queue.', Voice.person(PEOPLE.maya)),
          stationAt('implementation').id,
          actingAs(PEOPLE.maya),
        )
        .assignRun(run, LINE),
      PEOPLE.maya,
    );

  it('lets the person the new approval names give it, on a task held by another person', () => {
    const asked = askingApproval(held(), run, PEOPLE.leon, START);
    const approved = asked.answerAs(
      actingAs(PEOPLE.leon),
      openFrom(asked),
      said('Go ahead.', Voice.person(PEOPLE.leon)),
      'approved',
    );

    expect(
      asked.conversationStandingOf({
        person: PEOPLE.leon,
        team: TeamStanding.of({
          seesTeam: true,
          actsOnTeam: true,
          memberOfTeam: true,
        }),
        actors: everybodyActs,
      }),
    ).toBe('asked');
    expect(approved.openAsk?.approval?.status).toBe('approved');
    expect(approved.assignee).toEqual(PEOPLE.maya);
    expect(loadable(approved)).toBe(true);
  });

  it('lets the assignee give a new approval that names them', () => {
    const asked = askingApproval(
      answeredInWords(
        opened('implementation').assignRun(run, LINE),
        PEOPLE.leon,
      ),
      run,
      PEOPLE.leon,
      START,
    );
    const approved = asked.answerAs(
      actingAs(PEOPLE.leon),
      openFrom(asked),
      said('Go ahead.', Voice.person(PEOPLE.leon)),
      'approved',
    );

    expect(approved.openAsk?.approval?.status).toBe('approved');
  });

  it('refuses a decision on an older approval once the turn asks for a newer one', () => {
    const first = askingApproval(
      opened('implementation').assignRun(run, LINE),
      run,
      PEOPLE.leon,
      START,
    );
    const older = first.openAsk?.position ?? NotePosition.of(0);
    const second = askingApproval(
      first.answerAs(
        actingAs(PEOPLE.leon),
        openFrom(first),
        said('Not that issue.', Voice.person(PEOPLE.leon)),
      ),
      run,
      PEOPLE.leon,
      START,
    );
    const decide = (at: NotePosition) =>
      second.answerAs(
        actingAs(PEOPLE.leon),
        openFrom(second),
        said('Go ahead.', Voice.person(PEOPLE.leon)),
        'approved',
        null,
        at,
      );

    expect(() => decide(older)).toThrow(InvalidApprovalAnswerError);
    expect(
      decide(second.openAsk?.position ?? NotePosition.of(0)).openAsk?.approval
        ?.status,
    ).toBe('approved');
    expect(first.openAsk?.approval?.open).toBe(true);
  });

  it('tells the run what a newer approval runs with, as the person changed it', () => {
    const asked = askingApproval(held(), run, PEOPLE.leon, START);

    expect(
      asked.changesAt(openFrom(asked), 'approved', { body: 'y' })?.inputs
        .values,
    ).toEqual({ body: 'y' });
  });

  it('changes nothing where the request is dismissed, or is not what the task waits on', () => {
    const asked = askingApproval(held(), run, PEOPLE.leon, START);
    const question = held().putToAPerson(
      run,
      said('Which issue?', Voice.station(run)),
    );
    const edits = { body: 'y' };

    expect(asked.changesAt(openFrom(asked), 'dismissed', edits)).toBeNull();
    expect(asked.changesAt(NotePosition.of(99), 'approved', edits)).toBeNull();
    expect(
      question.changesAt(openFrom(question), 'approved', edits),
    ).toBeNull();
  });

  it('counts a newer connection ask as asked already, and only for that connection', () => {
    const asking = held().askToConnect(
      run,
      said('Connect Linear.', Voice.station(run)),
      connectionOf(PEOPLE.leon),
    ).task;
    const again = (of: UserId) =>
      asking.askToConnect(
        run,
        said('Connect Linear.', Voice.station(run)),
        connectionOf(of),
      ).asked;

    expect(again(PEOPLE.leon)).toBe(true);
    expect(again(PEOPLE.maya)).toBe(false);
  });

  it('answers a new connection ask once the person it names connects', () => {
    const asked = held().askToConnect(
      run,
      said('Connect Linear.', Voice.station(run)),
      connectionOf(PEOPLE.leon),
    ).task;
    const connected = asked.connectionMade(TEAM_ID, LINEAR, PEOPLE.leon, {
      line: LINE,
      at: START,
    });

    expect(
      asked.conversationStandingOf({
        person: PEOPLE.leon,
        team: TeamStanding.of({
          seesTeam: true,
          actsOnTeam: true,
          memberOfTeam: true,
        }),
        actors: everybodyActs,
      }),
    ).toBe('asked');
    expect(connected?.openAsk?.connectionAsk?.met).toBe(true);
    expect(connected?.awaitingReview).toBe(false);
    expect(connected?.assignee).toEqual(PEOPLE.maya);
  });
});

describe('a task unassigned while its turn asks a person on its team', () => {
  const asked = (): Task =>
    askingApproval(
      opened('implementation').assignRun(RunId.of('run_turn'), LINE),
      RunId.of('run_turn'),
      PEOPLE.leon,
      START,
    ).unassign();
  const note = (body: string) => ({
    line: LINE,
    body: TaskNoteBody.of(body),
    at: START,
    voice: Voice.person(PEOPLE.leon),
  });

  it('gives the person asked the team standing, so they may resolve it', () => {
    const task = asked();

    expect(task.assignee).toBeNull();
    expect(
      task.conversationStandingOf({
        person: PEOPLE.leon,
        team: TeamStanding.of({
          seesTeam: true,
          actsOnTeam: true,
          memberOfTeam: true,
        }),
        actors: everybodyActs,
      }),
    ).toBe('team');
  });

  it('assigns the person asked when they resolve it', () => {
    const task = asked();
    const resolved = task.resolveAs(
      actingAs(PEOPLE.leon),
      openFrom(task),
      note('Not needed.'),
    );

    expect(resolved.assignee).toEqual(PEOPLE.leon);
    expect(resolved.openConversation).toBeNull();
  });

  it('assigns the person asked when they answer in words', () => {
    const task = asked();
    const answered = task.answerAs(
      actingAs(PEOPLE.leon),
      openFrom(task),
      note('Use the staging key.'),
    );

    expect(answered.assignee).toEqual(PEOPLE.leon);
    expect(loadable(answered)).toBe(true);
  });
});

describe('what an answer reads', () => {
  const run = RunId.of('run_turn');
  const minute = (minutes: number) =>
    new Date(START.getTime() + minutes * 60_000);
  const said = (body: string, voice: Voice, at: Date) => ({
    line: LINE,
    body: TaskNoteBody.of(body),
    at,
    voice,
  });
  const working = () => opened('implementation').assignRun(run, LINE);
  const askedAt = (task: Task, minutes: number) =>
    task.putToAPerson(
      run,
      said('Which queue?', Voice.station(run), minute(minutes)),
    );
  const answeredBy = (task: Task, by: UserId, minutes: number) =>
    task.answerAs(
      actingAs(by),
      openFrom(task),
      said('The main one.', Voice.person(by), minute(minutes)),
    );
  const heardFrom = (task: Task, voice: Voice, minutes: number): Task => {
    const heard = task.reactTo(
      {
        kind: 'answers',
        to: openFrom(task),
        aside: null,
        line: LINE,
        body: TaskNoteBody.of('The main one.'),
        anchor: null,
      },
      {
        at: minute(minutes),
        voice,
        fromOutside: false,
        members: TEAM,
        attachments: [],
        ranksAtDestination: [],
      },
    );

    if (!heard) {
      throw new Error('the task did not take the message');
    }

    return heard;
  };
  const readTimes = (task: Task) =>
    task.notes
      .filter((note) => note.kind === 'asked')
      .map((note) => note.readAt);

  it('is every question asked so far, whoever answers, at the time of the answer', () => {
    const answered = answeredBy(askedAt(working(), 1), PEOPLE.leon, 2);

    expect(readTimes(answered)).toEqual([minute(2)]);
    expect(
      answered.notes.find((note) => note.kind === 'asked')?.readBy,
    ).toEqual(PEOPLE.leon);
    expect(answered.hasUnreadAsk).toBe(false);
  });

  it('is not the question asked after it, and not again what was read before', () => {
    const again = askedAt(answeredBy(askedAt(working(), 1), PEOPLE.leon, 2), 3);

    expect(readTimes(again)).toEqual([minute(2), null]);
    expect(again.hasUnreadAsk).toBe(true);
    expect(readTimes(answeredBy(again, PEOPLE.leon, 4))).toEqual([
      minute(2),
      minute(4),
    ]);
  });

  it('is also an earlier question that a server of the last version left unread', () => {
    const answered = answeredBy(askedAt(working(), 1), PEOPLE.leon, 2);
    const leftUnread = Task.rehydrate({
      ...answered,
      notes: answered.notes.map((note) =>
        note.kind === 'asked' ? note.unreadAgain() : note,
      ),
    });
    const again = askedAt(leftUnread, 3);

    expect(readTimes(again)).toEqual([null, null]);
    expect(readTimes(answeredBy(again, PEOPLE.leon, 4))).toEqual([
      minute(4),
      minute(4),
    ]);
  });

  it('is the question that an agent, a rule of the line or a correction answers', () => {
    const juno = SpeakingAgent.of({ id: 'agent_juno', name: 'Juno' });
    const asked = askedAt(working().handedTo(juno, minute(0)), 1);
    const byJuno = asked.answeredByAgent(
      said('The main one.', Voice.agent(juno), minute(2)),
    );
    const corrected = askedAt(byJuno, 3).corrected(
      said('No, the other one.', Voice.person(PEOPLE.leon), minute(4)),
      actingAs(PEOPLE.leon),
      TEAM,
    );
    const readers = (task: Task) =>
      task.notes
        .filter((note) => note.kind === 'asked')
        .map((note) => [note.readAt, note.readBy]);

    expect(readers(byJuno)).toEqual([[minute(2), null]]);
    expect(readers(heardFrom(asked, Voice.station(), 2))).toEqual([
      [minute(2), null],
    ]);
    expect(readers(corrected)).toEqual([
      [minute(2), null],
      [minute(4), PEOPLE.leon],
    ]);
  });

  it('is the question that a message to the run answers', () => {
    const answered = askedAt(working(), 1).receiveMessage(
      run,
      said('The main one.', Voice.person(PEOPLE.leon), minute(2)),
      stationAt('implementation').id,
      actingAs(PEOPLE.leon),
    );

    expect(readTimes(answered)).toEqual([minute(2)]);
  });

  it('is the question that a colleague answers from another tool', () => {
    const answered = heardFrom(
      askedAt(working(), 1),
      Voice.person(PEOPLE.maya),
      2,
    );

    expect(answered.assignee).toEqual(PEOPLE.leon);
    expect(readTimes(answered)).toEqual([minute(2)]);
  });

  it('is the approval that was decided and the account that was connected', () => {
    const approval = askingApproval(working(), run, PEOPLE.leon, minute(1));
    const decided = approval.answerAs(
      actingAs(PEOPLE.leon),
      openFrom(approval),
      said('Go ahead.', Voice.person(PEOPLE.leon), minute(2)),
      'approved',
    );
    const connected = working()
      .askToConnect(
        run,
        said('Connect Linear.', Voice.station(run), minute(1)),
        connectionOf(PEOPLE.leon),
      )
      .task.connectionMade(TEAM_ID, LINEAR, PEOPLE.leon, {
        line: LINE,
        at: minute(2),
      });

    expect(readTimes(decided)).toEqual([minute(2)]);
    expect(connected && readTimes(connected)).toEqual([minute(2)]);
  });

  it('is not a question of an earlier conversation that was closed without an answer', () => {
    const asked = askedAt(working(), 1);
    const closed = asked.resolveAs(
      actingAs(PEOPLE.leon),
      openFrom(asked),
      said('Not needed.', Voice.person(PEOPLE.leon), minute(2)),
    );
    const again = closed.askedAbout(
      said('Which host?', Voice.station(), minute(3)),
      closed.currentRunId,
    );

    expect(readTimes(answeredBy(again, PEOPLE.leon, 4))).toEqual([
      null,
      minute(4),
    ]);
  });

  it('is nothing for a message kept aside while a person holds the task', () => {
    const held = askedAt(
      opened('implementation')
        .assignRun(RunId.of('run_line'), LINE)
        .heldOnMessage(
          null,
          {
            id: HoldId.of('hold_1'),
            members: TEAM,
            line: LINE,
            currentRunStarted: true,
            at: START,
          },
          said('Use a bounded queue.', Voice.person(PEOPLE.leon), START),
          stationAt('implementation').id,
          actingAs(PEOPLE.leon),
        )
        .assignRun(run, LINE),
      1,
    );

    expect(readTimes(heardFrom(held, Voice.world(), 2))).toEqual([null]);
    expect(readTimes(answeredBy(held, PEOPLE.leon, 2))).toEqual([minute(2)]);
  });

  it('is nothing for a message kept while an approval waits, and for a conversation closed without an answer', () => {
    const approval = askingApproval(working(), run, PEOPLE.leon, minute(1));
    const kept = heardFrom(approval, Voice.world(), 2);
    const resolved = askedAt(working(), 1).resolveAs(
      actingAs(PEOPLE.leon),
      openFrom(askedAt(working(), 1)),
      said('Not needed.', Voice.person(PEOPLE.leon), minute(2)),
    );

    expect(readTimes(kept)).toEqual([null]);
    expect(readTimes(resolved)).toEqual([null]);
  });
});
