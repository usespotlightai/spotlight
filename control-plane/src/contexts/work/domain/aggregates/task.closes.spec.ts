import { itemAt } from '@shared-kernel/domain/item-at';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { closeHappening } from '@work/domain/value-objects/close-happening';
import { DeferredMove } from '@work/domain/value-objects/deferred-move.vo';
import {
  lineMapOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import type { PullRequestClose } from '@work/domain/value-objects/pull-request-close';
import { Reaction } from '@work/domain/value-objects/reaction.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-19T09:00:00.000Z');
const FIRST = new Date('2026-11-19T10:00:00.000Z');
const SECOND = new Date('2026-11-19T11:00:00.000Z');
const API = PullRequestUrl.of('https://github.com/acme/api/pull/7');
const DOCS = PullRequestUrl.of('https://github.com/acme/docs/pull/3');
const RUN = RunId.of('run_1');
const TRIAGE = StationId.of('station_triage');
const CHECK = StationId.of('station_check');
const COMPLETED = StationId.of('station_completed');

const station = (
  id: StationId,
  name: string,
  position: number,
  over: Partial<Parameters<typeof stationOf>[0]> = {},
) =>
  stationOf({
    id,
    key: StationKey.of(name.toLowerCase()),
    name: StationName.of(name),
    position,
    color: '#a3a8b0',
    ...over,
  });

// Where a close sends a task, by whether it is a merge. Each rule holds at one station only.
const lineWith = (
  rules: { merged?: StationId; unmerged?: StationId } = {},
  from = TRIAGE,
) =>
  lineMapOf({
    id: LineId.of('line_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    key: LineKey.of('delivery'),
    name: LineName.of('Delivery'),
    stations: [
      station(StationId.of('station_backlog'), 'Backlog', 0, {
        kind: 'backlog',
      }),
      station(TRIAGE, 'Triage', 1, { harness: HarnessId.of('dev') }),
      station(CHECK, 'Check', 2),
      station(COMPLETED, 'Completed', 3, { kind: 'completed' }),
    ],
    reactions: [
      ...(rules.merged
        ? [
            Reaction.of({
              happening: closeHappening(true),
              from,
              to: rules.merged,
            }),
          ]
        : []),
      ...(rules.unmerged
        ? [
            Reaction.of({
              happening: closeHappening(false),
              from,
              to: rules.unmerged,
            }),
          ]
        : []),
    ],
  });

const LINE = lineWith();

const working = () =>
  Task.add({
    line: LINE,
    at: TRIAGE,
    title: TaskTitle.of('Fix the queue'),
    rank: TaskRank.of('i'),
    now: NOW,
    newId: () => 'task_1',
  })
    .assignRun(RUN, LINE)
    .recordPullRequest(RUN, API, NOW, LINE)
    .recordPullRequest(RUN, DOCS, NOW, LINE);

const waiting = () => working().leaveRun(RUN, NOW);

const on = (line: ReturnType<typeof lineWith> | null) => ({
  line,
  ranksAtHeldMove: [],
});

const lastOf = (task: Task) => itemAt(task.notes, task.notes.length - 1);

const reactedTo = (
  task: Task,
  outcome: Parameters<Task['reactTo']>[0],
): Task => {
  const reacted = task.reactTo(outcome, {
    at: NOW,
    voice: Voice.world(),
    fromOutside: false,
    attachments: [],
    ranksAtDestination: [],
    members: TeamMembers.of([]),
  });

  if (!reacted) {
    throw new Error('the task did not react to the happening');
  }

  return reacted;
};

const LEON = UserId.of('user_leon');

const NOTE = {
  line: LINE,
  body: TaskNoteBody.of('A pull request closed.'),
  anchor: null,
};

const told = (task: Task, closed: PullRequestClose) =>
  reactedTo(task, { ...NOTE, kind: 'stays', closed });

const held = (task: Task, to: StationId, closed: PullRequestClose) => {
  const destination = LINE.stationAt(to);

  if (!destination) {
    throw new Error(`expected a station ${to.value}`);
  }

  return reactedTo(task, {
    ...NOTE,
    kind: 'held',
    to: destination,
    why: 'A pull request closed.',
    happening: closeHappening(closed.merged),
    closed,
  });
};

describe('Task, a move held until its last pull request closes', () => {
  const holding = (to: StationId, merged: boolean, task = waiting()) =>
    Task.rehydrate({
      ...task.pullRequestClosed(DOCS, FIRST, on(LINE), merged),
      pullRequestsHeldMove: DeferredMove.moveTo(to),
    });

  it('waits only for another pull request that is still open, and only to go elsewhere', () => {
    const closed = { url: DOCS, merged: false, at: FIRST };

    expect(held(waiting(), CHECK, closed).moveHeldTo).toEqual(CHECK);
    expect(() => held(waiting(), TRIAGE, closed)).toThrow(
      'is already at station station_triage',
    );
    expect(() =>
      held(waiting().pullRequestClosed(API, FIRST, on(LINE)), CHECK, closed),
    ).toThrow('has no other open pull request');
  });

  it('is let go when a person moves the task meanwhile', () => {
    const moved = holding(CHECK, true).moveTo(
      LINE,
      COMPLETED,
      TaskRank.of('m'),
      { ...NOTE, at: SECOND, voice: Voice.person(LEON) },
      { mover: LEON },
    );

    expect(moved.moveHeldTo).toBeNull();
  });

  it('is made by the last close, with a note that says so, and asks nobody after merges', () => {
    const moved = holding(CHECK, true).pullRequestClosed(
      API,
      SECOND,
      on(LINE),
      true,
    );

    expect(moved.stationId).toEqual(CHECK);
    expect(moved.moveHeldTo).toBeNull();
    expect(moved.awaitingReview).toBe(false);
    expect(lastOf(moved)).toMatchObject({
      body: TaskNoteBody.of(
        'Moved to Check when the last pull request of the task closed.',
      ),
      at: SECOND,
      anchor: null,
      attachments: [],
    });
  });

  it('keeps when the close that made it came', () => {
    const moved = holding(CHECK, true).pullRequestClosed(
      API,
      SECOND,
      on(LINE),
      true,
    );

    expect(
      moved.ownedPullRequests.find((each) => each.url.equals(API))?.routedAt,
    ).toEqual(SECOND);
  });

  it('asks nobody where a merge that the line has a rule for came after a close without one', () => {
    const moved = holding(CHECK, false).pullRequestClosed(
      API,
      SECOND,
      on(lineWith({ merged: CHECK })),
      true,
    );

    expect(moved.stationId).toEqual(CHECK);
    expect(moved.awaitingReview).toBe(false);
  });

  it('asks a person where the line moves the task for a close that merged nothing', () => {
    const moved = holding(CHECK, true).pullRequestClosed(
      API,
      SECOND,
      on(lineWith({ unmerged: CHECK })),
    );

    expect(moved.stationId).toEqual(CHECK);
    expect(moved.awaitingReview).toBe(true);
  });

  it('is let go where the rule of the station leads the last close elsewhere', () => {
    const released = holding(CHECK, true).pullRequestClosed(
      API,
      SECOND,
      on(lineWith({ merged: COMPLETED })),
      true,
    );

    expect(released.stationId).toEqual(TRIAGE);
    expect(released.moveHeldTo).toBeNull();
  });

  it('waits for the run that works on the task, with a note that says where it goes', () => {
    const task = holding(CHECK, true, working()).pullRequestClosed(
      API,
      SECOND,
      on(LINE),
      true,
    );

    expect(task.stationId).toEqual(TRIAGE);
    expect(task.moveHeldTo).toBeNull();
    expect(lastOf(task)?.body.value).toContain(
      'Moved to Check when the last pull request of the task closed.',
    );
  });

  it('is let go, and says nothing, where its line or its station is gone, or the task is there already', () => {
    for (const [to, line] of [
      [CHECK, null],
      [StationId.of('station_gone'), LINE],
      [TRIAGE, LINE],
    ] as const) {
      const task = holding(to, true);
      const released = task.pullRequestClosed(API, SECOND, on(line), true);

      expect(released.moveHeldTo).toBeNull();
      expect(released.stationId).toEqual(TRIAGE);
      expect(released.notes).toEqual(task.notes);
    }
  });
});

describe('Task, a close that decides and was told before the last one', () => {
  const KEEPS = lineWith({ unmerged: TRIAGE });
  const docsTold = (at = FIRST) =>
    told(waiting(), { url: DOCS, merged: false, at });
  const merges = (task: Task, line: ReturnType<typeof lineWith> | null) =>
    task.pullRequestClosed(API, SECOND, on(line), true);

  it('has a person asked once a merge the line has no rule for settles the rest', () => {
    const task = docsTold();
    const asked = merges(task, KEEPS);

    expect(task.awaitingReview).toBe(false);
    expect(asked.awaitingReview).toBe(true);
    expect(asked.stationId).toEqual(TRIAGE);
    expect(asked.notes).toHaveLength(task.notes.length + 1);
    expect(lastOf(asked)).toMatchObject({
      at: SECOND,
      anchor: null,
      attachments: [],
    });
    expect(lastOf(asked)?.body.value).toContain('closed without being merged');
  });

  it('has nobody asked again where the line has no rule for it, or is gone', () => {
    const task = docsTold();

    expect(merges(task, LINE).notes).toEqual(task.notes);
    expect(merges(task, null).notes).toEqual(task.notes);
  });

  it('leaves it to the happening of the merge where the line has a rule for that', () => {
    const task = docsTold(new Date(SECOND.getTime() + 60_000));

    expect(
      merges(task, lineWith({ merged: TRIAGE, unmerged: TRIAGE })).notes,
    ).toEqual(task.notes);
  });

  it('says nothing on a completed task', () => {
    const task = Task.rehydrate({ ...docsTold(), stationId: COMPLETED });

    expect(
      merges(task, lineWith({ unmerged: COMPLETED }, COMPLETED)).notes,
    ).toEqual(task.notes);
  });

  it('takes an earlier close for told once the last one is told, so that it asks nobody again', () => {
    const both = waiting()
      .pullRequestClosed(DOCS, FIRST, on(LINE))
      .pullRequestClosed(API, SECOND, on(LINE));
    const earlier = { url: DOCS, merged: false, at: FIRST };
    const last = { url: API, merged: false, at: SECOND };

    expect(told(both, last).hasRouted(earlier)).toBe(true);
    expect(told(both, earlier).hasRouted(last)).toBe(false);
  });

  it('keeps a merge that was told where a close from before it is told late', () => {
    const merged = told(waiting(), { url: API, merged: true, at: SECOND });
    const late = told(merged, { url: API, merged: false, at: FIRST });

    expect(late.ownedPullRequests).toEqual(merged.ownedPullRequests);
  });

  it('calls for a look back when the merge that is told completes it, before the merge is recorded', () => {
    const completedBy = (merged: boolean) => {
      const closed = { url: API, merged, at: SECOND };

      return reactedTo(waiting(), {
        ...NOTE,
        kind: 'moves',
        to: LINE.completed,
        why: 'A pull request closed.',
        happening: closeHappening(merged),
        closed,
        asks: null,
      });
    };

    expect(completedBy(true).finished).toBe(true);
    expect(completedBy(true).callsForALookBack(LINE)).toBe(true);
    expect(completedBy(false).callsForALookBack(LINE)).toBe(false);
  });
});
