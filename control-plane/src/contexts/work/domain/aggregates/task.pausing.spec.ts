import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { instanceOf } from '@shared-kernel/domain/instance-of.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskAnswered } from '@work/domain/events/task-answered.event';
import { TaskAsked } from '@work/domain/events/task-asked.event';
import { TaskRunDetached } from '@work/domain/events/task-run-detached.event';
import { TaskTurnAwaited } from '@work/domain/events/task-turn-awaited.event';
import { InvalidTaskTransitionError } from '@work/domain/exceptions/invalid-task-transition.error';
import { ApprovalNeeded } from '@work/domain/value-objects/approval-needed.vo';
import { ApprovalSubject } from '@work/domain/value-objects/approval-subject.vo';
import { AwaitedTurn } from '@work/domain/value-objects/awaited-turn.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import {
  lineMapOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { everybodyActs } from '@work/domain/value-objects/team-actors.fake-spec';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { ToolCall } from '@work/domain/value-objects/tool-call.vo';
import { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { describe, expect, it } from 'vitest';

const senderOf = (
  note: Parameters<Task['receiveMessage']>[1],
  team: TeamStanding,
): Parameters<Task['receiveMessage']>[3] => ({
  person: note.voice.author ?? UserId.of('user_nobody'),
  team,
  actors: everybodyActs,
});

const ACTING = TeamStanding.of({
  seesTeam: true,
  actsOnTeam: true,
  memberOfTeam: true,
});

const NOW = new Date('2026-09-29T09:00:00.000Z');
const RUN = RunId.of('run_1');
const BUILD = StationId.of('station_build');
const SHIP = StationId.of('station_ship');

const station = (
  id: StationId,
  key: string,
  position: number,
  extra: Partial<Parameters<typeof stationOf>[0]> = {},
) =>
  stationOf({
    id,
    key: StationKey.of(key),
    name: StationName.of(key),
    position,
    color: '#a3a8b0',
    ...extra,
  });

const line = lineMapOf({
  id: LineId.of('line_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  key: LineKey.of('delivery'),
  name: LineName.of('Delivery'),
  stations: [
    station(StationId.of('station_backlog'), 'backlog', 0, {
      kind: 'backlog',
    }),
    station(BUILD, 'build', 1, { harness: HarnessId.of('dev') }),
    station(SHIP, 'ship', 2, { harness: HarnessId.of('dev') }),
    station(StationId.of('station_completed'), 'completed', 3, {
      kind: 'completed',
    }),
  ],
});

const newNote = (body: string, voice: Voice) => ({
  line: null,
  body: TaskNoteBody.of(body),
  at: NOW,
  voice,
});

const assigned = () =>
  Task.add({
    line,
    at: BUILD,
    title: TaskTitle.of('Fix the queue'),
    rank: TaskRank.of('i'),
    createdBy: UserId.of('user_1'),
    now: NOW,
    newId: () => 'task_1',
  }).assignRun(RUN, line);

const paused = () =>
  assigned().putToAPerson(
    RUN,
    newNote('Which queue should I drain?', Voice.station(RUN)),
  );

const answer = (task: Task) =>
  task.answerAs(
    { person: UserId.of('user_1'), team: ACTING, actors: everybodyActs },
    NotePosition.of(0),
    newNote('The default one.', Voice.person(UserId.of('user_1'))),
  );

describe('a task put to a person by its current run', () => {
  it('keeps its current run while it waits on the person', () => {
    const task = paused();

    expect(task.hasCurrentRun(RUN)).toBe(true);
    expect(task.awaitingReview).toBe(true);
    expect(task.working).toBe(false);
    expect(task.idle).toBe(false);
  });

  it('asks its assignee, like any question', () => {
    const task = paused();

    expect(task.assignee?.value).toBe('user_1');
    expect(task.pullEvents().some((each) => each instanceof TaskAsked)).toBe(
      true,
    );
  });

  it('is put to a person only by its current run, and only once at a time', () => {
    expect(() =>
      assigned().putToAPerson(
        RunId.of('run_2'),
        newNote('Which?', Voice.station(RunId.of('run_2'))),
      ),
    ).toThrow(InvalidTaskTransitionError);
    expect(() =>
      paused().putToAPerson(RUN, newNote('And?', Voice.station(RUN))),
    ).toThrow(InvalidTaskTransitionError);
  });

  it('wants no new run while its run waits, and none once answered', () => {
    expect(paused().wantsRun(line)).toBe(false);
    expect(answer(paused()).wantsRun(line)).toBe(false);
  });

  it('keeps the answer for the waiting run to be given', () => {
    const task = answer(paused());

    expect(task.working).toBe(true);
    expect(task.unacknowledged.map((each) => each.body.value)).toEqual([
      'The default one.',
    ]);
    expect(
      task.acknowledgeUpTo(RUN, NotePosition.of(1), NOW).unacknowledged,
    ).toHaveLength(0);
  });

  it('hands an answer to the next run’s briefing where the task has no current run', () => {
    const asked = assigned().askedAbout(
      newNote('Which queue should I drain?', Voice.station(RUN)),
      RUN,
    );

    expect(asked.running).toBe(false);
    expect(answer(asked).unacknowledged).toEqual([]);
    expect(answer(asked).wantsRun(line)).toBe(true);
  });

  it('can be put to a person again by the same run once answered', () => {
    const again = answer(paused()).putToAPerson(
      RUN,
      newNote('Ready for review.', Voice.station(RUN)),
    );

    expect(again.awaitingReview).toBe(true);
    expect(again.hasCurrentRun(RUN)).toBe(true);
    expect(again.openConversation?.from).toEqual(NotePosition.of(0));
  });

  it('is left by its run when that run ends while the person is still asked', () => {
    const task = paused().leaveRun(RUN, NOW);

    expect(task.running).toBe(false);
    expect(task.awaitingReview).toBe(true);
    expect(paused().leaveRun(RunId.of('run_2'), NOW).hasCurrentRun(RUN)).toBe(
      true,
    );
  });

  it('takes a message from a person to the waiting run as their answer to its open question', () => {
    const received = paused().receiveMessage(
      RUN,
      newNote('The default one.', Voice.person(UserId.of('user_1'))),
      BUILD,
      senderOf(
        newNote('The default one.', Voice.person(UserId.of('user_1'))),
        ACTING,
      ),
    );

    expect(received.awaitingReview).toBe(false);
    expect(received.notes[1]?.kind).toBe('answered');
    expect(received.pullEvents()).toContainEqual(
      new TaskAnswered(received.id, received.workspaceId, RUN, null, NOW),
    );
  });

  it('takes words to a run waiting on an approval as a message, leaving the approval to be decided', () => {
    const approving = assigned().clearFor(
      ApprovalSubject.toolCall(
        ToolCall.of(Tool.of('linear.comment'), ToolInputs.of({ body: 'x' })),
      ),
      ApprovalNeeded.of('linear.comment', 'It posts publicly.'),
      newNote('Approve linear.comment?', Voice.station(RUN)),
      RUN,
      null,
    ).task;

    const received = approving.receiveMessage(
      RUN,
      newNote('Why do you need it?', Voice.person(UserId.of('user_1'))),
      BUILD,
      senderOf(
        newNote('Why do you need it?', Voice.person(UserId.of('user_1'))),
        ACTING,
      ),
    );

    expect(approving.decisionPending).toBe(true);
    expect(received.awaitingReview).toBe(true);
    expect(received.notes[1]?.kind).toBe('message');
    expect(
      received.pullEvents().some((each) => each instanceof TaskAnswered),
    ).toBe(false);
  });

  it('takes a message from a person to a working run as a message, answering nothing', () => {
    const received = assigned().receiveMessage(
      RUN,
      newNote('Use the staging queue.', Voice.person(UserId.of('user_1'))),
      BUILD,
      senderOf(
        newNote('Use the staging queue.', Voice.person(UserId.of('user_1'))),
        ACTING,
      ),
    );

    expect(received.notes[0]?.kind).toBe('message');
    expect(
      received.pullEvents().some((each) => each instanceof TaskAnswered),
    ).toBe(false);
  });

  it('says it was answered for its current run, so that run is taken up', () => {
    const task = answer(paused());

    expect(task.pullEvents()).toContainEqual(
      new TaskAnswered(task.id, task.workspaceId, RUN, null, NOW),
    );
    expect(task.takesUp(RUN)).toBe(true);
    expect(paused().takesUp(RUN)).toBe(false);
  });

  describe('clearing the calls of its run whose outcome Spotlight did not learn (R11-P2-96)', () => {
    const cutoffOf = (task: Task) =>
      task.pullEvents().find((each) => each instanceof TaskAnswered)
        ?.unknownOutcomeCutoff;
    const answeredIn = (voice: Voice) =>
      paused().reactTo(
        {
          kind: 'answers',
          to: NotePosition.of(0),
          line,
          body: TaskNoteBody.of('The default one.'),
          anchor: null,
          aside: null,
        },
        {
          at: new Date(NOW.getTime() + 60_000),
          voice,
          fromOutside: false,
          attachments: [],
          ranksAtDestination: [],
          members: TeamMembers.of([]),
        },
      );

    it('clears the calls made before the question with the answer of a person', () => {
      expect(cutoffOf(answer(paused()))).toEqual(NOW);
    });

    it('clears none with an answer from the line or from a station run', () => {
      const byTheLine = answeredIn(Voice.world());
      const byARun = answeredIn(Voice.station(RUN));

      expect(byTheLine && cutoffOf(byTheLine)).toBeNull();
      expect(byARun && cutoffOf(byARun)).toBeNull();
    });
  });

  it('passes an answer its run never received to the next run’s briefing once it leaves its run', () => {
    const answered = answer(paused());

    expect(answered.leaveRun(RUN, NOW).unacknowledged).toEqual([]);
    expect(
      answered.moveTo(
        line,
        StationId.of('station_backlog'),
        TaskRank.of('j'),
        newNote('Moved on.', Voice.person(UserId.of('user_1'))),
        { mover: UserId.of('user_1') },
      ).unacknowledged,
    ).toEqual([]);
    expect(
      answered.askedAbout(newNote('Stopped.', Voice.station(RUN)), RUN)
        .unacknowledged,
    ).toEqual([]);
  });

  it('detaches its waiting run when a person parks it in the backlog, so the run ends', () => {
    const task = paused();
    task.pullEvents();

    const moved = task.moveTo(
      line,
      StationId.of('station_backlog'),
      TaskRank.of('j'),
      newNote('Moved on.', Voice.person(UserId.of('user_1'))),
      { mover: UserId.of('user_1') },
    );

    expect(moved.running).toBe(false);
    expect(moved.pullEvents()).toContainEqual(
      new TaskRunDetached(moved.id, moved.workspaceId, RUN),
    );
  });
});

describe('a task awaiting the turn its run handed over', () => {
  const TURN = AwaitedTurn.of(RUN, 1);
  const awaiting = () =>
    assigned().awaitTurn({
      turn: TURN,
      note: newNote('Which queue should I drain?', Voice.station(RUN)),
      session: HarnessSession.of('session_1'),
      runner: null,
      runAsked: true,
    });

  it('puts itself to a person, records the session and remembers the turn it awaits', () => {
    const task = awaiting();

    expect(task.awaitingReview).toBe(true);
    expect(task.session?.value).toBe('session_1');
    expect(task.awaitedTurn?.equals(TURN)).toBe(true);
    expect(task.hasCurrentRun(RUN)).toBe(true);
  });

  it('is stored awaiting only a turn of its own run', () => {
    expect(() => Task.rehydrate({ ...awaiting() })).not.toThrow();
    expect(() =>
      Task.rehydrate({
        ...awaiting(),
        awaitedTurn: AwaitedTurn.of(RunId.of('run_9'), 1),
      }),
    ).toThrow('awaits the turn of a run it does not hold');
  });

  it('says whether the run itself asked when it puts the task to a person', () => {
    const askedOf = (runAsked: boolean) =>
      assigned()
        .awaitTurn({
          turn: TURN,
          note: newNote('Which queue should I drain?', Voice.station(RUN)),
          session: null,
          runner: null,
          runAsked,
        })
        .pullEvents()
        .find((each) => each instanceof TaskAsked);

    expect(askedOf(true)).toMatchObject({ runAsked: true });
    expect(askedOf(false)).toMatchObject({ runAsked: false });
  });

  it('hands the work over for the turn a run of the line awaits', () => {
    expect(
      awaiting()
        .pullEvents()
        .find((each) => each instanceof TaskTurnAwaited),
    ).toMatchObject({ turn: TURN, handsOver: true });
  });

  it('awaits a turn once, so a redelivered turn asks nobody twice', () => {
    const task = awaiting();

    expect(
      task.awaitTurn({
        turn: TURN,
        note: newNote('Which queue?', Voice.station(RUN)),
        session: null,
        runner: null,
        runAsked: true,
      }),
    ).toBe(task);
  });

  it('only records the turn when it already awaits a person', () => {
    const task = paused().awaitTurn({
      turn: TURN,
      note: newNote('A second question.', Voice.station(RUN)),
      session: null,
      runner: null,
      runAsked: true,
    });

    expect(task.notes).toHaveLength(1);
    expect(task.awaitedTurn?.equals(TURN)).toBe(true);
  });

  it('says which turn an answer was to, and awaits it no more (R7)', () => {
    const answered = answer(awaiting());
    const said = instanceOf(
      TaskAnswered,
      answered.pullEvents().find((each) => each instanceof TaskAnswered),
    );

    expect(said.awaitedTurn?.equals(TURN)).toBe(true);
    expect(answered.awaitedTurn).toBeNull();
    expect(answered.answeredTurnAt).toEqual(NOW);
  });

  it('forgets the answer to the last turn once it awaits the next one', () => {
    const next = answer(awaiting()).awaitTurn({
      turn: AwaitedTurn.of(RUN, 2),
      note: newNote('And which region?', Voice.station(RUN)),
      session: null,
      runner: null,
      runAsked: true,
    });

    expect(next.awaitingReview).toBe(true);
    expect(next.answeredTurnAt).toBeNull();
  });

  it('says an answer to an approval was to no turn (R7b)', () => {
    const said = instanceOf(
      TaskAnswered,
      answer(paused())
        .pullEvents()
        .find((each) => each instanceof TaskAnswered),
    );

    expect(said.awaitedTurn).toBeNull();
  });

  it('awaits no turn of a run it no longer holds', () => {
    const left = awaiting().leaveRun(RUN, NOW);

    expect(left.awaitedTurn).toBeNull();
    expect(() => Task.rehydrate({ ...left, awaitedTurn: TURN })).toThrow(
      InconsistentStateError,
    );
  });

  it('awaits only a turn of the run it holds', () => {
    expect(() =>
      assigned().awaitTurn({
        turn: AwaitedTurn.of(RunId.of('run_9'), 1),
        note: newNote('Which?', Voice.station(RunId.of('run_9'))),
        session: null,
        runner: null,
        runAsked: true,
      }),
    ).toThrow(InvalidTaskTransitionError);
  });
});
