import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskEndingReported } from '@work/domain/events/task-ending-reported.event';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { closeHappening } from '@work/domain/value-objects/close-happening';
import {
  lineMapOf,
  routesOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { ProposalOrigin } from '@work/domain/value-objects/proposal-origin.vo';
import { Reaction } from '@work/domain/value-objects/reaction.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskFailure } from '@work/domain/value-objects/task-failure.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-27T09:00:00.000Z');
const LATER = new Date('2026-12-27T10:00:00.000Z');
const BUILD = StationId.of('station_build');
const COMPLETED = StationId.of('station_completed');
const RUN = RunId.of('run_1');
const URL = PullRequestUrl.of('https://github.com/acme/web/pull/7');

const DELIVERY = {
  id: LineId.of('line_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  key: LineKey.of('delivery'),
  name: LineName.of('Delivery'),
  stations: [
    stationOf({
      id: StationId.of('station_backlog'),
      key: StationKey.of('backlog'),
      name: StationName.of('Backlog'),
      position: 0,
      kind: 'backlog',
    }),
    stationOf({
      id: BUILD,
      key: StationKey.of('build'),
      name: StationName.of('Build'),
      position: 1,
      harness: HarnessId.of('dev'),
      routes: routesOf({ stations: [], ends: true }),
    }),
    stationOf({
      id: COMPLETED,
      key: StationKey.of('completed'),
      name: StationName.of('Completed'),
      position: 2,
      kind: 'completed',
    }),
  ],
};
const LINE = lineMapOf(DELIVERY);

const IN_CHAT = ProposalOrigin.inChat({
  chatId: ChatId.of('chat_1'),
  position: MessagePosition.of(1),
});

const task = (proposedIn: ProposalOrigin | null = IN_CHAT) =>
  Task.add({
    line: LINE,
    at: BUILD,
    title: TaskTitle.of('Back off'),
    rank: TaskRank.of('i'),
    createdBy: UserId.of('user_1'),
    proposedIn,
    now: NOW,
    newId: () => 'task_1',
  });

const note = (body: string) => ({
  line: LINE,
  body: TaskNoteBody.of(body),
  at: LATER,
  voice: Voice.world(),
});

const reported = (from: Task) =>
  from
    .pullEvents()
    .filter(
      (each): each is TaskEndingReported => each instanceof TaskEndingReported,
    );

describe('how a task ended, for the chat that proposed it', () => {
  it('names the task, its pull requests and the chat when the task finishes', () => {
    const finished = task()
      .assignRun(RUN, LINE)
      .recordPullRequest(RUN, URL, NOW, LINE)
      .finishHere(RUN, LINE, note('Done.'));
    const [event, ...more] = reported(finished);

    expect(more).toEqual([]);
    expect(event.chatId.value).toBe('chat_1');
    expect(event.at).toEqual(LATER);
    expect(event.ending.state).toBe('completed');
    expect(event.ending.task.equals(TaskId.of('task_1'))).toBe(true);
    expect(event.ending.title.value).toBe('Back off');
    expect(event.ending.pullRequests.map((each) => each.value)).toEqual([
      URL.value,
    ]);
  });

  it('says why the task failed, and says it once while the same failure comes again', () => {
    const failed = task()
      .assignRun(RUN, LINE)
      .failed(
        TaskFailure.fromRun('timed-out'),
        note('The run took too long.'),
        RUN,
        LINE,
      );

    expect(reported(failed).map((each) => each.ending.reason)).toEqual([
      'The run took too long.',
    ]);
    expect(
      reported(
        failed.failed(
          TaskFailure.fromRun('timed-out'),
          note('The run took too long.'),
          null,
          LINE,
        ),
      ),
    ).toEqual([]);
  });

  it('says nothing of another failure while the first still waits for somebody', () => {
    const failed = task()
      .assignRun(RUN, LINE)
      .failed(
        TaskFailure.fromRun('timed-out'),
        note('The run took too long.'),
        RUN,
        LINE,
      );
    failed.pullEvents();

    expect(
      reported(
        failed.failed(
          TaskFailure.fromRun('exited'),
          note('The run stopped.'),
          null,
          LINE,
        ),
      ),
    ).toEqual([]);
  });

  it('names the station of a failure, and who deleted a task', () => {
    const [failure] = reported(
      task()
        .assignRun(RUN, LINE)
        .failed(TaskFailure.fromRun('timed-out'), note('Too long.'), RUN, LINE),
    );
    const [deletion] = reported(
      task().deleted(LINE, LATER, UserId.of('user_1')),
    );

    expect(failure.ending.station?.value).toBe('Build');
    expect(deletion.ending.by?.value).toBe('user_1');
  });

  it('says that an open task was deleted, and nothing more of one that finished', () => {
    expect(
      reported(task().deleted(LINE, LATER)).map((each) => each.ending.state),
    ).toEqual(['deleted']);

    const finished = task()
      .assignRun(RUN, LINE)
      .finishHere(RUN, LINE, note('Done.'));
    finished.pullEvents();

    expect(reported(finished.deleted(LINE, LATER))).toEqual([]);
  });

  it.each([
    { recorded: null, withheld: false },
    { recorded: false, withheld: false },
    { recorded: true, withheld: true },
  ])(
    'keeps its title and reason from the chat only where text from outside is known to have led to it, with $recorded recorded and no agent on it',
    ({ recorded, withheld }) => {
      const open = Task.rehydrate({ ...task(), isLedFromOutside: recorded });

      expect(
        reported(open.deleted(LINE, LATER)).map(
          ({ ending }) => ending.fromOutside,
        ),
      ).toEqual([withheld]);
    },
  );

  it('tells nobody of a task that no chat proposed', () => {
    const byTask = ProposalOrigin.byTask({
      taskId: TaskId.of('task_0'),
      number: 1,
    });

    expect(reported(task(null).deleted(LINE, LATER))).toEqual([]);
    expect(reported(task(byTask).deleted(LINE, LATER))).toEqual([]);
  });
});

describe('whether an agent looks what a task left behind', () => {
  const JUNO = SpeakingAgent.of({ id: 'agent_juno', name: 'Juno' });
  const opened = (proposedIn: ProposalOrigin | null = null) =>
    task(proposedIn)
      .assignRun(RUN, LINE)
      .recordPullRequest(RUN, URL, NOW, LINE);
  const finished = (each: Task) => each.finishHere(RUN, LINE, note('Done.'));
  const merged = (each: Task) =>
    each.pullRequestClosed(
      URL,
      LATER,
      { line: null, ranksAtHeldMove: [] },
      true,
    );

  it('does once it merged a change and is completed', () => {
    expect(merged(opened()).callsForALookBack(LINE)).toBe(false);
    expect(merged(finished(opened())).callsForALookBack(LINE)).toBe(true);
  });

  it('does not while the merge still moves it on, and does once it is there', () => {
    const line = lineMapOf({
      ...DELIVERY,
      reactions: [
        Reaction.of({
          happening: closeHappening(true),
          from: BUILD,
          to: COMPLETED,
        }),
      ],
    });
    const destination = line.completed;
    const waiting = merged(finished(opened()));
    const moved = waiting.reactTo(
      {
        kind: 'moves',
        line,
        to: destination,
        body: TaskNoteBody.of('Merged.'),
        anchor: null,
        why: 'Merged.',
        happening: closeHappening(true),
        closed: { url: URL, merged: true, at: LATER },
        asks: null,
      },
      {
        at: LATER,
        voice: Voice.world(),
        fromOutside: false,
        attachments: [],
        ranksAtDestination: [],
        members: TeamMembers.of([]),
      },
    );

    expect(waiting.callsForALookBack(line)).toBe(false);
    expect(moved?.stationId).toEqual(COMPLETED);
    expect(moved?.callsForALookBack(line)).toBe(true);
    expect(moved?.mergedAfterItEnded).toBe(false);
  });

  it('does when it is merged after it was completed, also where each merge leads elsewhere', () => {
    const line = lineMapOf({
      ...DELIVERY,
      reactions: [Reaction.of({ happening: closeHappening(true), to: BUILD })],
    });
    const completed = opened()
      .leaveRun(RUN, NOW)
      .moveTo(line, COMPLETED, TaskRank.of('i'), note('Completed.'), {
        mover: UserId.of('user_leon'),
      });

    expect(completed.callsForALookBack(line)).toBe(false);
    expect(merged(completed).callsForALookBack(line)).toBe(true);
    expect(completed.mergedAfterItEnded).toBe(false);
    expect(
      completed.pullRequestClosed(
        URL,
        new Date(+LATER + 1),
        { line: null, ranksAtHeldMove: [] },
        true,
      ).mergedAfterItEnded,
    ).toBe(true);
  });

  it('does not while another pull request still holds the move back', () => {
    const line = lineMapOf({
      ...DELIVERY,
      reactions: [
        Reaction.of({
          happening: closeHappening(true),
          from: BUILD,
          to: COMPLETED,
        }),
      ],
    });
    const other = PullRequestUrl.of('https://github.com/acme/docs/pull/3');
    const both = finished(opened().recordPullRequest(RUN, other, NOW, LINE));

    expect(merged(both).callsForALookBack(line)).toBe(false);
  });

  it('does not when nothing was merged', () => {
    const closed = finished(opened()).pullRequestClosed(
      URL,
      LATER,
      { line: null, ranksAtHeldMove: [] },
      false,
    );

    expect(finished(opened()).callsForALookBack(LINE)).toBe(false);
    expect(closed.callsForALookBack(LINE)).toBe(false);
  });

  it('does also when an agent follows it from a chat', () => {
    expect(
      merged(finished(opened(IN_CHAT)))
        .handedTo(JUNO, LATER)
        .callsForALookBack(LINE),
    ).toBe(true);
  });
});
