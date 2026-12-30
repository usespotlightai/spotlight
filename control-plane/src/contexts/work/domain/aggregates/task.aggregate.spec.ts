import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { instanceOf } from '@shared-kernel/domain/instance-of.fake-spec';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { AgentCommand } from '@shared-kernel/domain/value-objects/agent-command.vo';
import { Happening } from '@shared-kernel/domain/value-objects/happening.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskNote } from '@work/domain/entities/task-note.entity';
import { TaskActedOn } from '@work/domain/events/task-acted-on.event';
import { TaskAsked } from '@work/domain/events/task-asked.event';
import { TaskDeleted } from '@work/domain/events/task-deleted.event';
import { TaskFailed } from '@work/domain/events/task-failed.event';
import { TaskMoved } from '@work/domain/events/task-moved.event';
import { TaskPassed } from '@work/domain/events/task-passed.event';
import { TaskReopened } from '@work/domain/events/task-reopened.event';
import { TaskRunDetached } from '@work/domain/events/task-run-detached.event';
import { TaskStartedOver } from '@work/domain/events/task-started-over.event';
import { AssignedToAnotherPersonError } from '@work/domain/exceptions/assigned-to-another-person.error';
import { AssigneeWithoutAccessError } from '@work/domain/exceptions/assignee-without-access.error';
import { DraftAlreadySentError } from '@work/domain/exceptions/draft-already-sent.error';
import { InvalidTaskRevisionError } from '@work/domain/exceptions/invalid-task-revision.error';
import { InvalidTaskTransitionError } from '@work/domain/exceptions/invalid-task-transition.error';
import { MoveDeniedError } from '@work/domain/exceptions/move-denied.error';
import { NoRepositoryError } from '@work/domain/exceptions/no-repository.error';
import { NotATeamMemberError } from '@work/domain/exceptions/not-a-team-member.error';
import { NotOnTheTeamAskedError } from '@work/domain/exceptions/not-on-the-team-asked.error';
import { NothingSaidError } from '@work/domain/exceptions/nothing-said.error';
import { ReopenedByNobodyError } from '@work/domain/exceptions/reopened-by-nobody.error';
import { StaleTaskRevisionError } from '@work/domain/exceptions/stale-task-revision.error';
import { TaskNotReopenableError } from '@work/domain/exceptions/task-not-reopenable.error';
import { TeamMembershipRequiredError } from '@work/domain/exceptions/team-membership-required.error';
import { UnknownStationError } from '@work/domain/exceptions/unknown-station.error';
import { UnknownTaskError } from '@work/domain/exceptions/unknown-task.error';
import { UnreviewablePullRequestError } from '@work/domain/exceptions/unreviewable-pull-request.error';
import { Anchor } from '@work/domain/value-objects/anchor.vo';
import { ApprovalNeeded } from '@work/domain/value-objects/approval-needed.vo';
import { ApprovalSubject } from '@work/domain/value-objects/approval-subject.vo';
import type { Attachment } from '@work/domain/value-objects/attachment.vo';
import { Branch } from '@work/domain/value-objects/branch.vo';
import { CommitSha } from '@work/domain/value-objects/commit-sha.vo';
import { DeferredMove } from '@work/domain/value-objects/deferred-move.vo';
import { DraftGeneration } from '@work/domain/value-objects/draft-generation.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import type { HeldMark } from '@work/domain/value-objects/held-mark.vo';
import { HoldId } from '@work/domain/value-objects/hold-id.vo';
import {
  lineMapOf,
  repositoryOf,
  routesOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import { Mark } from '@work/domain/value-objects/mark.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import type { BranchPullRequest } from '@work/domain/value-objects/opening-reconciliation';
import { OwnedPullRequest } from '@work/domain/value-objects/owned-pull-request.vo';
import type { ProposalOrigin } from '@work/domain/value-objects/proposal-origin.vo';
import { PushedHead } from '@work/domain/value-objects/pushed-head.vo';
import { Reaction } from '@work/domain/value-objects/reaction.vo';
import { ResolvedHandover } from '@work/domain/value-objects/resolved-handover.vo';
import { ReviewedPullRequest } from '@work/domain/value-objects/reviewed-pull-request.vo';
import { TaskDescription } from '@work/domain/value-objects/task-description.vo';
import { TaskFailure } from '@work/domain/value-objects/task-failure.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskRevision } from '@work/domain/value-objects/task-revision.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { everybodyActs } from '@work/domain/value-objects/team-actors.fake-spec';
import { TeamActors } from '@work/domain/value-objects/team-actors.vo';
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

const OWNER = {
  person: UserId.of('user_1'),
  team: ACTING,
  actors: everybodyActs,
};

const NOTHING_HELD = { line: null, ranksAtHeldMove: [] };

const withNotes = (task: Task, ...notes: TaskNote[]) =>
  Task.rehydrate({
    isLedFromOutside: false,
    revision: TaskRevision.first(),
    id: task.id,
    workspaceId: task.workspaceId,
    stationId: task.stationId,
    title: task.title,
    branch: task.branch,
    description: task.description,
    rank: task.rank,
    currentRunId: task.currentRunId,
    session: task.session,
    claimedBy: task.claimedBy,
    notes: [...task.notes, ...notes].map((each, place) =>
      TaskNote.of({ ...each, position: NotePosition.of(place) }),
    ),
    createdAt: task.createdAt,
    originStationId: task.originStationId,
    createdBy: task.createdBy,
    openedFrom: task.openedFrom,
    reviewedPullRequest: task.reviewedPullRequest,
    ownedPullRequests: task.ownedPullRequests,
    finishedAt: task.finishedAt,
    version: task.version,
  });

const added = (description?: TaskDescription) =>
  Task.add({
    line: LINE,
    at: StationId.of('station_1'),
    title: TaskTitle.of('Fix the queue'),
    description,
    rank: TaskRank.of('i'),
    createdBy: UserId.of('user_1'),
    now: new Date('2026-08-27T09:15:00.000Z'),
    newId: () => 'task_1',
  });

const NOW = new Date('2026-08-29T12:00:00.000Z');

const actsOf = (task: Task) =>
  task
    .pullEvents()
    .filter((each): each is TaskActedOn => each instanceof TaskActedOn)
    .map((each) => ({
      action: each.action,
      by: each.by.value,
      after: each.after?.value ?? null,
    }));

const saidOf = (task: Task) =>
  task
    .pullEvents()
    .filter((each): each is TaskActedOn => each instanceof TaskActedOn)
    .map((each) => each.notePosition?.value ?? null);

const station = (
  id: string,
  name: string,
  position: number,
  over: Partial<Parameters<typeof stationOf>[0]> = {},
) =>
  stationOf({
    id: StationId.of(id),
    key: StationKey.of(id.replace('_', '-')),
    name: StationName.of(name),
    position,
    color: '#a3a8b0',
    ...over,
  });

const LINE = lineMapOf({
  id: LineId.of('line_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  key: LineKey.of('delivery'),
  name: LineName.of('Delivery'),
  stations: [
    station('station_0', 'Backlog', 0, { kind: 'backlog' }),
    station('station_1', 'Triage', 1, {
      harness: HarnessId.of('dev'),
      routes: routesOf({
        stations: [StationId.of('station_2')],
        ends: true,
      }),
    }),
    station('station_2', 'Spec', 2, { harness: HarnessId.of('dev') }),
    station('completed_1', 'Completed', 3, { kind: 'completed' }),
  ],
});

const RUN = RunId.of('run_1');
const HERE = StationId.of('station_1');

const newNote = {
  line: null,
  body: TaskNoteBody.of('Reproduced on restart.'),
  at: NOW,
  voice: Voice.station(),
};

const ownersNote = { ...newNote, voice: Voice.person(OWNER.person) };

const lastOf = (task: Task) => itemAt(task.notes, task.notes.length - 1);

const happenedOn = (
  task: Task,
  note: Parameters<Task['receiveMessage']>[1],
): Task => {
  const reacted = task.reactTo(
    {
      kind: 'stays',
      closed: null,
      line: note.line ?? LINE,
      body: note.body,
      anchor: note.anchor ?? null,
    },
    {
      at: note.at,
      voice: note.voice,
      fromOutside: false,
      attachments: [],
      ranksAtDestination: [],
      members: TeamMembers.of([]),
    },
  );

  if (!reacted) {
    throw new Error('the task did not react to the happening');
  }

  return reacted;
};

describe('Task, the station a note is written at', () => {
  it('names the station the task is at, from its own line', () => {
    const noted = added().notedByStation({ ...newNote, line: LINE });

    expect(lastOf(noted)?.station?.value).toBe('Triage');
    expect(lastOf(noted)?.stationId.value).toBe('station_1');
  });

  it('names no station when its line no longer has it', () => {
    expect(lastOf(added().notedByStation(newNote))?.station).toBeNull();
  });
});

describe('Task, the agent commands its description has the agent run', () => {
  const filed = (agentCommands?: readonly AgentCommand[]) =>
    Task.add({
      line: LINE,
      at: StationId.of('station_1'),
      title: TaskTitle.of('Stop bare 404s'),
      rank: TaskRank.of('i'),
      filedByMaintenance: true,
      ...(agentCommands && { agentCommands }),
      now: NOW,
      newId: () => 'task_1',
    });

  it('keeps each once, as it was filed with them', () => {
    const check = AgentCommand.of('maintenance check');

    expect(
      filed([check, AgentCommand.of('maintenance check')]).agentCommands,
    ).toEqual([check]);
  });

  it('keeps that maintenance filed it', () => {
    expect(filed().openedFrom.kind).toBe('maintenance');
    expect(added().openedFrom.kind).toBe('person');
  });

  it('lets a person move it to another work station only from the one maintenance filed it at', () => {
    const moved = (task: Task, to: string) =>
      task.moveTo(LINE, StationId.of(to), TaskRank.of('m'), ownersNote, {
        mover: OWNER.person,
      });
    const rerouted = moved(filed(), 'station_2');

    expect(rerouted.stationId).toEqual(StationId.of('station_2'));
    expect(() => moved(rerouted, 'station_1')).toThrow(MoveDeniedError);
    expect(() => moved(added(), 'station_2')).toThrow(MoveDeniedError);
  });

  it('has none unless it is filed with some, whatever its origin', () => {
    expect(filed().agentCommands).toEqual([]);
    expect(added().agentCommands).toEqual([]);
  });
});

describe('Task', () => {
  it('is at the station it was added to', () => {
    expect(added().stationId).toEqual(StationId.of('station_1'));
  });

  it('belongs to the workspace of the line it was added to', () => {
    expect(added().workspaceId).toEqual(LINE.workspaceId);
  });

  it('will not be added at a station off its line', () => {
    expect(() =>
      Task.add({
        line: LINE,
        at: StationId.of('station_9'),
        title: TaskTitle.of('Fix the queue'),
        rank: TaskRank.of('i'),
        now: NOW,
        newId: () => 'task_1',
      }),
    ).toThrow(UnknownStationError);
  });

  it('will not be opened at the station that ends its line', () => {
    expect(() =>
      Task.add({
        line: LINE,
        at: StationId.of('completed_1'),
        title: TaskTitle.of('Fix the queue'),
        rank: TaskRank.of('i'),
        now: NOW,
        newId: () => 'task_1',
      }),
    ).toThrow(InvalidTaskTransitionError);
  });

  it('remembers it was opened by a person, or received from an integration', () => {
    expect(added().openedFrom.encoded).toBe('person');

    const received = Task.add({
      line: LINE,
      at: StationId.of('station_1'),
      title: TaskTitle.of('Fix the queue'),
      rank: TaskRank.of('i'),
      receivedFrom: Happening.of('slack.app_mention'),
      now: NOW,
      newId: () => 'task_1',
    });

    expect(received.openedFrom.integration?.value).toBe('slack');
    expect(received.pullEvents()).toContainEqual(
      expect.objectContaining({ kind: 'task.opened', fromIntegration: true }),
    );
  });

  it('is added without a description', () => {
    expect(added().description).toBeNull();
  });

  it('keeps the description it was given', () => {
    const task = added(TaskDescription.of('## Steps'));

    expect(task.description?.value).toBe('## Steps');
  });

  it('remembers when it was created', () => {
    expect(added().createdAt).toEqual(new Date('2026-08-27T09:15:00.000Z'));
  });

  it('takes an identity of its own', () => {
    expect(added().id.value).toBe('task_1');
  });

  it('is at the station it was moved to', () => {
    const moved = added().react(
      LINE,
      StationId.of('station_2'),
      TaskRank.of('m'),
      newNote,
    );

    expect(moved.stationId).toEqual(StationId.of('station_2'));
  });

  it('keeps everything else across a move', () => {
    const moved = added(TaskDescription.of('## Steps')).react(
      LINE,
      StationId.of('station_2'),
      TaskRank.of('m'),
      newNote,
    );

    expect(moved.id.value).toBe('task_1');
    expect(moved.title.value).toBe('Fix the queue');
    expect(moved.description?.value).toBe('## Steps');
  });

  it('leaves the task it was moved from where it was', () => {
    const task = added();
    task.react(LINE, StationId.of('station_2'), TaskRank.of('m'), newNote);

    expect(task.stationId).toEqual(StationId.of('station_1'));
  });

  it('takes a new place in the station it is already at', () => {
    const reordered = added().reorderTo(TaskRank.of('m'));

    expect(reordered.rank.value).toBe('m');
    expect(reordered.stationId).toEqual(StationId.of('station_1'));
  });

  it('keeps a note of what a station left behind', () => {
    const noted = withNotes(
      added(),
      TaskNote.of({
        position: NotePosition.of(0),
        voice: Voice.station(),
        station: StationName.of('Triage'),
        stationId: StationId.of('station_triage'),
        body: TaskNoteBody.of('Reproduced on restart.'),
        at: new Date('2026-08-28T10:00:00.000Z'),
        kind: 'passed',
      }),
    );

    expect(noted.notes.map((each) => each.body.value)).toEqual([
      'Reproduced on restart.',
    ]);
  });

  it('keeps its notes in the order they were left', () => {
    const noted = withNotes(
      added(),
      TaskNote.of({
        position: NotePosition.of(0),
        voice: Voice.station(),
        station: StationName.of('Triage'),
        stationId: StationId.of('station_triage'),
        body: TaskNoteBody.of('First'),
        at: new Date('2026-08-28T10:00:00.000Z'),
        kind: 'passed',
      }),
      TaskNote.of({
        position: NotePosition.of(0),
        voice: Voice.station(),
        station: StationName.of('Spec'),
        stationId: StationId.of('station_spec'),
        body: TaskNoteBody.of('Second'),
        at: new Date('2026-08-28T11:00:00.000Z'),
        kind: 'passed',
      }),
    );

    expect(noted.notes.map((each) => each.station?.value)).toEqual([
      'Triage',
      'Spec',
    ]);
  });

  it('carries the notes across a move, and records the move', () => {
    const noted = withNotes(
      added(),
      TaskNote.of({
        position: NotePosition.of(0),
        voice: Voice.station(),
        station: StationName.of('Triage'),
        stationId: StationId.of('station_triage'),
        body: TaskNoteBody.of('Reproduced.'),
        at: new Date('2026-08-28T10:00:00.000Z'),
        kind: 'passed',
      }),
    ).react(LINE, StationId.of('station_2'), TaskRank.of('m'), newNote);

    expect(noted.notes).toHaveLength(2);
    expect(noted.notes[0]?.body.value).toBe('Reproduced.');
    expect(noted.notes[1]?.kind).toBe('passed');
  });

  it('is the same task as another of the same id', () => {
    expect(added().equals(added())).toBe(true);
  });
});

describe('Task, sending a shared draft', () => {
  it('moves the draft on once it is sent with the generation it was written in', () => {
    const sent = added().sendDraft(DraftGeneration.of(0));

    expect(sent.draftGeneration).toEqual(DraftGeneration.of(1));
    expect(sent.sendDraft(null)).toBe(sent);
  });

  it('tells that a draft was sent, and which', () => {
    const task = added();
    task.pullEvents();

    expect(task.sendDraft(DraftGeneration.of(0)).pullEvents()).toEqual([
      expect.objectContaining({
        kind: 'task.draft-sent',
        generation: DraftGeneration.of(0),
      }),
    ]);
  });

  it('refuses a second send of the same generation', () => {
    const sent = added().sendDraft(DraftGeneration.of(0));

    expect(() => sent.sendDraft(DraftGeneration.of(0))).toThrow(
      DraftAlreadySentError,
    );
  });
});

describe('Task, holding a mark', () => {
  const THREAD = Mark.of('slack.thread', '170.9');

  it('records that it was marked, once, and knows since when', () => {
    const marked = added().markedBy(THREAD, NOW);
    const again = marked.markedBy(THREAD, new Date('2026-12-01T00:00:00.000Z'));

    expect(marked.holdsMark(THREAD)?.since).toEqual(NOW);
    expect(again).toBe(marked);
    expect(
      marked.pullEvents().filter((each) => each.kind === 'task.marked'),
    ).toHaveLength(1);
  });

  it('lets a mark go', () => {
    expect(added().markedBy(THREAD, NOW).releaseMark(THREAD).marks).toEqual([]);
  });
});

describe('Task, reopened by a word', () => {
  const MENTIONED = Happening.of('slack.mention.received');
  const SENT_TO_SPEC = Happening.of('github.issue.reopened');
  const REACTING = lineMapOf({
    id: LINE.id,
    workspaceId: LINE.workspaceId,
    teamId: LINE.teamId,
    key: LINE.key,
    name: LINE.name,
    stations: LINE.stations,
    reactions: [
      Reaction.of({ happening: SENT_TO_SPEC, to: StationId.of('station_2') }),
    ],
  });
  const ADA = UserId.of('ada');
  const said = {
    ...newNote,
    voice: Voice.person(ADA),
    anchor: Anchor.of({ body: 'Look again.' }),
  };
  const ended = () =>
    added().assignRun(RUN, LINE).finishHere(RUN, LINE, newNote);

  it('reopens a finished task where it is, with the word, as a send-back', () => {
    const reopened = ended().reopen(LINE, MENTIONED, TaskRank.of('m'), said);

    expect(reopened.finished).toBe(false);
    expect(reopened.stationId).toEqual(HERE);
    expect(reopened.wantsRun(LINE)).toBe(true);
    expect(actsOf(reopened)).toContainEqual({
      action: 'sent-back',
      by: 'ada',
      after: null,
    });
  });

  it('names the word that reopened it on the send-back (DOP-31)', () => {
    const reopened = ended().reopen(
      REACTING,
      SENT_TO_SPEC,
      TaskRank.of('m'),
      said,
    );
    const word = reopened.notes[reopened.notes.length - 1];

    expect(word.voice.author).toEqual(ADA);
    expect(saidOf(reopened)).toContain(word.position.value);
  });

  it('reopens a finished task where the line reacts to what was said', () => {
    expect(ended().reopensAt(REACTING, SENT_TO_SPEC)).toEqual(
      StationId.of('station_2'),
    );
    expect(ended().reopensAt(REACTING, MENTIONED)).toEqual(HERE);
  });

  it('reopens a finished task at another station', () => {
    const reopened = ended().reopen(
      REACTING,
      SENT_TO_SPEC,
      TaskRank.of('m'),
      said,
    );

    expect(reopened.finished).toBe(false);
    expect(reopened.stationId).toEqual(StationId.of('station_2'));
  });

  it('records the move to another station as the move of the person who spoke', () => {
    const { notes } = ended().reopen(
      REACTING,
      SENT_TO_SPEC,
      TaskRank.of('m'),
      said,
    );
    const move = itemAt(notes, notes.length - 1)?.move;

    expect(move?.by).toBe('person');
    expect(move?.who).toEqual(ADA);
  });

  it('does not reopen a task that is not finished', () => {
    expect(() =>
      added().reopen(LINE, MENTIONED, TaskRank.of('m'), said),
    ).toThrow(TaskNotReopenableError);
  });

  it('keeps a completed task finished when a person writes on it', () => {
    const completed = added().react(
      LINE,
      StationId.of('completed_1'),
      TaskRank.of('m'),
      newNote,
    );

    const written = completed.receiveMessage(
      null,
      said,
      null,
      senderOf(said, ACTING),
    );

    expect(written.finished).toBe(true);
    expect(written.stationId).toEqual(StationId.of('completed_1'));
  });

  it('does not reopen a completed task', () => {
    const completed = added().react(
      LINE,
      StationId.of('completed_1'),
      TaskRank.of('m'),
      newNote,
    );

    expect(completed.reopenableOn(LINE)).toBe(false);
    expect(() =>
      completed.reopen(LINE, MENTIONED, TaskRank.of('m'), said),
    ).toThrow(TaskNotReopenableError);
  });

  it('keeps no live working copy once finished, also while it can still reopen', () => {
    const reopened = ended().reopen(LINE, MENTIONED, TaskRank.of('m'), said);

    expect(ended().keepsNoLiveWorkingCopy).toBe(true);
    expect(added().keepsNoLiveWorkingCopy).toBe(false);
    expect(reopened.keepsNoLiveWorkingCopy).toBe(false);
  });

  it('says that it is reopened once, however it goes on, and not while it stays as it was', () => {
    const reopenings = (task: Task) =>
      task.pullEvents().filter((each) => each.kind === 'task.reopened');
    const told = [new TaskReopened(added().id, LINE.workspaceId)];
    const mover = { mover: ADA };
    const written = { ...said, line: LINE };
    const finished = () => {
      const task = ended();
      expect(reopenings(task)).toEqual([]);
      return task;
    };

    expect(
      reopenings(finished().reopen(LINE, MENTIONED, TaskRank.of('m'), said)),
    ).toEqual(told);
    expect(
      reopenings(
        finished().reopen(REACTING, SENT_TO_SPEC, TaskRank.of('m'), said),
      ),
    ).toEqual(told);
    expect(
      reopenings(
        finished().receiveMessage(RUN, written, HERE, senderOf(said, ACTING)),
      ),
    ).toEqual(told);
    expect(
      reopenings(
        finished().moveTo(
          LINE,
          StationId.of('station_2'),
          TaskRank.of('m'),
          said,
          mover,
        ),
      ),
    ).toEqual(told);
    expect(
      reopenings(
        finished().moveTo(
          LINE,
          StationId.of('completed_1'),
          TaskRank.of('m'),
          said,
          mover,
        ),
      ),
    ).toEqual([]);
    expect(
      reopenings(
        added().react(
          LINE,
          StationId.of('station_2'),
          TaskRank.of('m'),
          newNote,
        ),
      ),
    ).toEqual([]);
  });

  it('does not take a word from the world as a reopening', () => {
    expect(() =>
      ended().reopen(LINE, MENTIONED, TaskRank.of('m'), {
        ...said,
        voice: Voice.world(),
      }),
    ).toThrow(ReopenedByNobodyError);
  });

  it('does not reopen with nothing said', () => {
    expect(() =>
      ended().reopen(LINE, MENTIONED, TaskRank.of('m'), {
        ...said,
        anchor: null,
      }),
    ).toThrow(NothingSaidError);
  });

  describe('the revisions its latest run here can carry', () => {
    const visiting = (task: Task) =>
      Task.revisionsOfLatestRunHere(task.revision).map((each) => each.value);

    it('keeps the revision its latest run there was queued at, through finishing in place and back', () => {
      const queued = added().assignRun(RUN, LINE);
      const finished = queued.finishHere(RUN, LINE, newNote);

      expect(visiting(finished)).toContain(queued.revision.value);

      const again = finished
        .reopen(LINE, MENTIONED, TaskRank.of('m'), said)
        .assignRun(RunId.of('run_2'), LINE);

      expect(visiting(again)).toContain(again.revision.value);

      const finishedAgain = again.finishHere(RunId.of('run_2'), LINE, newNote);

      expect(finishedAgain.stationId).toEqual(HERE);
      expect(visiting(finishedAgain)).toContain(again.revision.value);
    });

    it('advances its revision in place only when its current run finishes it', () => {
      const finished = added()
        .assignRun(RUN, LINE)
        .finishHere(RUN, LINE, newNote);

      expect(() => finished.finishHere(RUN, LINE, newNote)).toThrow(
        InvalidTaskTransitionError,
      );
    });

    it('leaves the revisions of an earlier stay behind once it moves', () => {
      const queued = added().assignRun(RUN, LINE);
      const moved = queued
        .finishHere(RUN, LINE, newNote)
        .reopen(REACTING, SENT_TO_SPEC, TaskRank.of('m'), said);

      expect(moved.stationId).toEqual(StationId.of('station_2'));
      expect(visiting(moved)).not.toContain(queued.revision.value);
    });

    it('has only its first revision before it ever moves', () => {
      expect(visiting(added())).toEqual([0]);
    });
  });
});

describe('Task, what it is doing', () => {
  const created = () =>
    Task.add({
      line: LINE,
      at: StationId.of('station_1'),
      title: TaskTitle.of('Fix the queue'),
      rank: TaskRank.of('i'),
      createdBy: UserId.of('user_1'),
      now: new Date('2026-08-28T12:00:00.000Z'),
      newId: () => 'task_1',
    });

  const asked = () =>
    TaskNote.of({
      position: NotePosition.of(0),
      voice: Voice.station(),
      station: StationName.of('Triage'),
      stationId: StationId.of('station_triage'),
      body: TaskNoteBody.of('Which queue did you mean?'),
      at: new Date('2026-08-28T12:00:00.000Z'),
      kind: 'passed',
    });

  it('is idle when nobody has taken it up', () => {
    const task = created();

    expect(task.running).toBe(false);
    expect(task.idle).toBe(true);
  });

  it('is not idle while it has a current run', () => {
    const task = created().assignRun(RunId.of('run_1'), LINE);

    expect(task.running).toBe(true);
    expect(task.idle).toBe(false);
  });

  it('is not idle while it waits on a person', () => {
    const task = created().askedAbout({ ...asked(), line: null }, null);

    expect(task.running).toBe(false);
    expect(task.idle).toBe(false);
  });
  describe('the conversation it was worked in', () => {
    const session = HarnessSession.of('session_1');
    const runner = RunnerId.of('runner_1');

    const WORKING = RunId.of('run_working');
    const workedBy = () =>
      Task.rehydrate({ ...added(), currentRunId: WORKING });
    const sessionRecorded = () =>
      Task.rehydrate({
        ...workedBy().recordSession(WORKING, session, runner),
        currentRunId: null,
      });

    it('ignores a session reported by a run that no longer works it', () => {
      expect(
        workedBy().recordSession(RunId.of('run_gone'), session, runner).session,
      ).toBeNull();
    });

    it('is not there until a run has worked it', () => {
      expect(added().session).toBeNull();
    });

    it('is remembered once one has, with the runner that leases it', () => {
      const recorded = workedBy().recordSession(WORKING, session, runner);

      expect(recorded.session).toEqual(session);
      expect(recorded.claimedBy).toEqual(runner);
    });

    it('is told once, and again only when the session or its runner changes', () => {
      const keptBy = (by: RunnerId | null) => {
        const task = workedBy().recordSession(WORKING, session, by);
        task.pullEvents();
        return task;
      };
      const leased = keptBy(runner);
      const free = keptBy(null);
      const other = HarnessSession.of('session_2');

      expect(leased.recordSession(WORKING, session, runner)).toBe(leased);
      expect(free.recordSession(WORKING, session, null)).toBe(free);
      for (const changed of [
        leased.recordSession(WORKING, session, null),
        leased.recordSession(WORKING, session, RunnerId.of('runner_2')),
        free.recordSession(WORKING, session, runner),
        leased.recordSession(WORKING, other, runner),
      ]) {
        expect(changed.pullEvents().map((each) => each.kind)).toEqual([
          'task.session-kept',
        ]);
      }
    });

    it('survives being put to a person', () => {
      const asked = sessionRecorded().askedAbout(newNote, null);

      expect(asked.session).toEqual(session);
      expect(asked.claimedBy).toEqual(runner);
      expect(asked.awaitingReview).toBe(true);
    });

    it('is left behind when the task is passed on', () => {
      const passed = sessionRecorded().react(
        LINE,
        StationId.of('station_2'),
        TaskRank.of('m'),
        newNote,
      );

      expect(passed.session).toBeNull();
      expect(passed.claimedBy).toBeNull();
    });

    it('is left behind when the task is moved by hand', () => {
      const moved = sessionRecorded().react(
        LINE,
        StationId.of('station_2'),
        TaskRank.of('m'),
        newNote,
      );

      expect(moved.session).toBeNull();
      expect(moved.claimedBy).toBeNull();
    });

    it('hands the conversation to the next run', () => {
      const carried = sessionRecorded().resume();

      expect(carried.session).toEqual(session);
    });

    it('requests no conversation when there is none to return to', () => {
      expect(added().resume().session).toBeNull();
    });

    it('survives a person answering what it was waiting on', () => {
      const answered = sessionRecorded()
        .askedAbout(newNote, null)
        .answerAs(OWNER, NotePosition.of(0), ownersNote);

      expect(answered.awaitingReview).toBe(false);
      expect(answered.session).toEqual(session);
      expect(answered.claimedBy).toEqual(runner);
      expect(answered.stationId).toEqual(StationId.of('station_1'));
    });

    it('survives being reordered where it is', () => {
      const reordered = sessionRecorded().reorderTo(TaskRank.of('m'));

      expect(reordered.session).toEqual(session);
      expect(reordered.claimedBy).toEqual(runner);
      expect(reordered.stationId).toEqual(StationId.of('station_1'));
    });
  });

  describe('waiting on a person', () => {
    it('waits from the asking until they answer', () => {
      const asked = added().askedAbout(newNote, null);

      expect(asked.awaitingReview).toBe(true);
      expect(
        asked.answerAs(OWNER, NotePosition.of(0), ownersNote).awaitingReview,
      ).toBe(false);
    });

    it('stops waiting once the task is moved by hand', () => {
      const moved = added()
        .askedAbout(newNote, null)
        .react(LINE, StationId.of('station_2'), TaskRank.of('m'), newNote);

      expect(moved.awaitingReview).toBe(false);
    });
  });

  describe('what waits for a person', () => {
    it('waits for nobody until it is put to someone', () => {
      expect(added().openConversation).toBeNull();
    });

    it('waits for an ending once it has been put to someone', () => {
      expect(added().askedAbout(newNote, null).openConversation).toEqual({
        from: NotePosition.of(0),
        to: null,
      });
    });

    it('still waits for it after an answer', () => {
      const asked = added()
        .askedAbout(newNote, null)
        .answerAs(OWNER, NotePosition.of(0), ownersNote);

      expect(asked.openConversation).not.toBeNull();
    });

    it('waits for nothing once it has moved on', () => {
      const passed = added()
        .askedAbout(newNote, null)
        .react(LINE, StationId.of('station_2'), TaskRank.of('m'), newNote);

      expect(passed.openConversation).toBeNull();
    });

    it('rejects an answer to something nobody was asked', () => {
      expect(() =>
        added().answerAs(OWNER, NotePosition.of(0), ownersNote),
      ).toThrow(InvalidTaskTransitionError);
    });
  });

  describe('resolving what was put to a person without an answer', () => {
    it('waits for nothing once they resolve it, and notes that they did', () => {
      const resolved = added()
        .askedAbout(newNote, null)
        .resolveAs(OWNER, NotePosition.of(0), ownersNote);

      expect(resolved.openConversation).toBeNull();
      expect(resolved.awaitingReview).toBe(false);
      expect(resolved.notes[resolved.notes.length - 1]).toMatchObject({
        kind: 'passed',
        form: 'resolved',
      });
    });

    it('opens the same conversation again on reopening, waiting on a person', () => {
      const reopened = added()
        .askedAbout(newNote, null)
        .resolveAs(OWNER, NotePosition.of(0), ownersNote)
        .reopenAs(OWNER, NotePosition.of(0), ownersNote);

      expect(reopened.openConversation).toEqual({
        from: NotePosition.of(0),
        to: null,
      });
      expect(reopened.awaitingReview).toBe(true);
    });

    it('rejects reopening a conversation that nobody resolved', () => {
      const passed = added()
        .askedAbout(newNote, null)
        .react(LINE, StationId.of('station_2'), TaskRank.of('m'), newNote);

      expect(() =>
        passed.reopenAs(OWNER, NotePosition.of(0), ownersNote),
      ).toThrow(InvalidTaskTransitionError);
    });

    it('tells that it was reopened, and when', () => {
      const reopened = added()
        .askedAbout(newNote, null)
        .resolveAs(OWNER, NotePosition.of(0), ownersNote)
        .reopenAs(OWNER, NotePosition.of(0), ownersNote);

      expect(
        reopened
          .pullEvents()
          .filter((each) => each.kind === 'task.conversation-reopened'),
      ).toEqual([expect.objectContaining({ taskId: reopened.id, at: NOW })]);
    });

    it('rejects reopening where nobody was ever asked', () => {
      expect(() =>
        added().reopenAs(OWNER, NotePosition.of(0), ownersNote),
      ).toThrow(InvalidTaskTransitionError);
    });

    it('rejects resolving a conversation that starts somewhere else', () => {
      const asked = added().askedAbout(newNote, null);

      expect(() =>
        asked.resolveAs(OWNER, NotePosition.of(1), ownersNote),
      ).toThrow(InvalidTaskTransitionError);
    });
  });

  describe('who it belongs to', () => {
    it('is owned by whoever created it from the start', () => {
      expect(added().assignee).toEqual(UserId.of('user_1'));
    });

    it('falls back to the creator when a person is asked and none is set', () => {
      const asked = added().unassign().askedAbout(newNote, null);

      expect(asked.assignee).toEqual(UserId.of('user_1'));
    });

    it('keeps the assignee it already has when a person is asked', () => {
      const asked = added()
        .assign(UserId.of('user_2'), TeamMembers.of([UserId.of('user_2')]))
        .askedAbout(newNote, null);

      expect(asked.assignee).toEqual(UserId.of('user_2'));
    });

    it('records a new assignee once, and nothing when it stays the same', () => {
      const members = TeamMembers.of([UserId.of('user_2')]);
      const task = added();
      task.pullEvents();
      const assigned = task.assign(UserId.of('user_2'), members);

      expect(assigned.pullEvents().map((each) => each.kind)).toEqual([
        'task.assigned',
      ]);
      expect(assigned.assign(UserId.of('user_2'), members)).toBe(assigned);
    });

    it('stays with a suspended person who has it, and is given to no other', () => {
      const ana = UserId.of('user_2');
      const ben = UserId.of('user_3');
      const members = TeamMembers.of([ana, ben]);
      const assigned = added().giveTo(ana, members, TeamActors.of([ana, ben]));

      expect(assigned.giveTo(ana, members, TeamActors.of([ben]))).toBe(
        assigned,
      );
      expect(() => assigned.giveTo(ben, members, TeamActors.of([ana]))).toThrow(
        AssigneeWithoutAccessError,
      );
      expect(() =>
        assigned.giveTo(UserId.of('user_4'), members, everybodyActs),
      ).toThrow(NotATeamMemberError);
    });
  });

  describe('waiting on the team', () => {
    const ANA = UserId.of('user_2');
    const BEN = UserId.of('user_3');
    const MEMBERS = TeamMembers.of([ANA, BEN]);
    const onTeam = (person: UserId) => ({
      person,
      team: TeamStanding.of({
        seesTeam: true,
        actsOnTeam: true,
        memberOfTeam: MEMBERS.includes(person),
      }),
      actors: everybodyActs,
    });
    const unowned = () =>
      Task.add({
        line: LINE,
        at: HERE,
        title: TaskTitle.of('Alert fired'),
        rank: TaskRank.of('i'),
        now: new Date('2026-08-27T09:15:00.000Z'),
        newId: () => 'task_1',
      }).askedAbout(newNote, null);
    const said = (by: UserId) => ({ ...newNote, voice: Voice.person(by) });

    it('has no assignee when nobody opened it and a person is asked', () => {
      expect(unowned().assignee).toBeNull();
    });

    const ASKED = NotePosition.of(0);

    it('stands as the team for a member of the team', () => {
      expect(
        unowned().conversationStandingOf({
          person: ANA,
          team: TeamStanding.of({
            seesTeam: true,
            actsOnTeam: true,
            memberOfTeam: true,
          }),
          actors: everybodyActs,
        }),
      ).toBe('team');
      expect(
        unowned().conversationStandingOf({
          person: ANA,
          team: TeamStanding.of({
            seesTeam: true,
            actsOnTeam: false,
            memberOfTeam: false,
          }),
          actors: everybodyActs,
        }),
      ).toBeNull();
    });

    it('goes to the first member of the team who answers, and records the assignment', () => {
      const task = unowned();
      task.pullEvents();
      const answered = task.answerAs(onTeam(ANA), ASKED, said(ANA));

      expect(answered.assignee).toEqual(ANA);
      expect(answered.pullEvents().map((each) => each.kind)).toContain(
        'task.assigned',
      );
      expect(
        answered.conversationStandingOf({
          person: BEN,
          team: TeamStanding.of({
            seesTeam: true,
            actsOnTeam: true,
            memberOfTeam: true,
          }),
          actors: everybodyActs,
        }),
      ).toBeNull();
    });

    it('goes to the member of the team who resolves it', () => {
      expect(
        unowned().resolveAs(onTeam(BEN), ASKED, said(BEN)).assignee,
      ).toEqual(BEN);
    });

    it('refuses an answer, a resolve and a message from a workspace admin who is not on the team', () => {
      const ADMIN = UserId.of('user_9');
      const admin = onTeam(ADMIN);

      expect(() => unowned().answerAs(admin, ASKED, said(ADMIN))).toThrow(
        NotOnTheTeamAskedError,
      );
      expect(() => unowned().resolveAs(admin, ASKED, said(ADMIN))).toThrow(
        NotOnTheTeamAskedError,
      );
      expect(() =>
        unowned().receiveMessage(
          RUN,
          said(ADMIN),
          HERE,
          senderOf(said(ADMIN), admin.team),
        ),
      ).toThrow(NotOnTheTeamAskedError);
    });

    it('refuses the assignee once they no longer act on the team', () => {
      const seesOnly = {
        person: ANA,
        team: TeamStanding.of({
          seesTeam: true,
          actsOnTeam: false,
          memberOfTeam: false,
        }),
        actors: everybodyActs,
      };

      expect(() =>
        unowned().assign(ANA, MEMBERS).answerAs(seesOnly, ASKED, said(ANA)),
      ).toThrow(TeamMembershipRequiredError);
    });

    it('lets only the assignee reopen what they resolved', () => {
      const resolved = unowned().resolveAs(onTeam(ANA), ASKED, said(ANA));

      expect(() => resolved.reopenAs(onTeam(BEN), ASKED, said(BEN))).toThrow(
        AssignedToAnotherPersonError,
      );
      expect(
        resolved.reopenAs(onTeam(ANA), ASKED, said(ANA)).openConversation,
      ).not.toBeNull();
    });

    it('refuses an answer from a member once another person is the assignee', () => {
      const assigned = unowned().assign(ANA, MEMBERS);

      expect(() => assigned.answerAs(onTeam(BEN), ASKED, said(BEN))).toThrow(
        AssignedToAnotherPersonError,
      );
      expect(() => assigned.resolveAs(onTeam(BEN), ASKED, said(BEN))).toThrow(
        AssignedToAnotherPersonError,
      );
    });

    it('goes to the member of the team who answers it on the run', () => {
      expect(
        unowned().receiveMessage(
          RUN,
          said(BEN),
          HERE,
          senderOf(said(BEN), ACTING),
        ).assignee,
      ).toEqual(BEN);
    });

    it('refuses an answer on the run from a member once another person is the assignee', () => {
      expect(() =>
        unowned()
          .assign(ANA, MEMBERS)
          .receiveMessage(RUN, said(BEN), HERE, senderOf(said(BEN), ACTING)),
      ).toThrow(AssignedToAnotherPersonError);
    });

    it('stays without an assignee when the station answers', () => {
      expect(
        unowned().reactTo(
          {
            kind: 'answers',
            to: ASKED,
            line: LINE,
            body: newNote.body,
            anchor: null,
            aside: null,
          },
          {
            at: NOW,
            voice: Voice.station(),
            fromOutside: false,
            attachments: [],
            ranksAtDestination: [],
            members: MEMBERS,
          },
        )?.assignee,
      ).toBeNull();
    });

    it('stays with its assignee when another member answers it from outside', () => {
      const answered = present(
        unowned()
          .assign(ANA, MEMBERS)
          .reactTo(
            {
              kind: 'answers',
              to: ASKED,
              line: LINE,
              body: newNote.body,
              anchor: null,
              aside: null,
            },
            {
              at: NOW,
              voice: Voice.world(BEN),
              fromOutside: false,
              attachments: [],
              ranksAtDestination: [],
              members: MEMBERS,
            },
          ),
      );

      expect(answered.assignee).toEqual(ANA);
      expect(answered.awaitingReview).toBe(false);
      // No turn waited for it, so none has to start again.
      expect(answered.answeredTurnAt).toBeNull();
      expect(actsOf(answered).map((each) => each.action)).not.toContain(
        'answered',
      );
    });

    const SEES_ONLY = TeamStanding.of({
      seesTeam: true,
      actsOnTeam: false,
      memberOfTeam: false,
    });
    const OUTSIDE = TeamStanding.outside();
    const ADMIN_OFF_THE_TEAM = TeamStanding.of({
      seesTeam: true,
      actsOnTeam: true,
      memberOfTeam: false,
    });

    it('refuses an answer and a resolve from a person who only sees the team, and from a person outside the workspace', () => {
      for (const [team, error] of [
        [SEES_ONLY, TeamMembershipRequiredError],
        [OUTSIDE, UnknownTaskError],
      ] as const) {
        const viewer = { person: BEN, team, actors: everybodyActs };

        expect(() => unowned().answerAs(viewer, ASKED, said(BEN))).toThrow(
          error,
        );
        expect(() => unowned().resolveAs(viewer, ASKED, said(BEN))).toThrow(
          error,
        );
      }
    });

    it('refuses a reopen from a workspace admin off the team, a person who only sees it and a person outside the workspace', () => {
      const resolved = unowned()
        .resolveAs(onTeam(ANA), ASKED, said(ANA))
        .unassign();
      const ADMIN = UserId.of('user_9');

      expect(() =>
        resolved.reopenAs(
          { person: ADMIN, team: ADMIN_OFF_THE_TEAM, actors: everybodyActs },
          ASKED,
          said(ADMIN),
        ),
      ).toThrow(NotOnTheTeamAskedError);
      expect(() =>
        resolved.reopenAs(
          { person: BEN, team: SEES_ONLY, actors: everybodyActs },
          ASKED,
          said(BEN),
        ),
      ).toThrow(TeamMembershipRequiredError);
      expect(() =>
        resolved.reopenAs(
          { person: BEN, team: OUTSIDE, actors: everybodyActs },
          ASKED,
          said(BEN),
        ),
      ).toThrow(UnknownTaskError);
      expect(
        resolved.reopenAs(onTeam(BEN), ASKED, said(BEN)).openConversation,
      ).not.toBeNull();
    });

    it('refuses a message from a person who only sees the team or is outside the workspace, whether or not it answers', () => {
      const quiet = () =>
        Task.add({
          line: LINE,
          at: HERE,
          title: TaskTitle.of('Alert fired'),
          rank: TaskRank.of('i'),
          now: new Date('2026-08-27T09:15:00.000Z'),
          newId: () => 'task_1',
        });

      for (const [team, error] of [
        [SEES_ONLY, TeamMembershipRequiredError],
        [OUTSIDE, UnknownTaskError],
      ] as const) {
        const viewer = { person: BEN, team, actors: everybodyActs };

        expect(() =>
          unowned().receiveMessage(RUN, said(BEN), HERE, viewer),
        ).toThrow(error);
        expect(() =>
          quiet().receiveMessage(null, said(BEN), HERE, viewer),
        ).toThrow(error);
      }
    });

    it('takes a message from a member as a message while nothing waits', () => {
      const quiet = Task.add({
        line: LINE,
        at: HERE,
        title: TaskTitle.of('Alert fired'),
        rank: TaskRank.of('i'),
        now: new Date('2026-08-27T09:15:00.000Z'),
        newId: () => 'task_1',
      });

      const received = quiet.receiveMessage(null, said(BEN), HERE, onTeam(BEN));

      expect(received.assignee).toBeNull();
      expect([...received.notes].pop()?.kind).toBe('message');
    });

    it('refuses a note in another person’s voice', () => {
      expect(() => unowned().answerAs(onTeam(ANA), ASKED, said(BEN))).toThrow(
        InvalidTaskTransitionError,
      );
      expect(() =>
        unowned().receiveMessage(RUN, said(BEN), HERE, onTeam(ANA)),
      ).toThrow(InvalidTaskTransitionError);
    });

    it('names the refused action when a workspace admin off the team resolves what waits for the team', () => {
      const ADMIN = UserId.of('user_9');

      expect(() =>
        unowned().resolveAs(
          { person: ADMIN, team: ADMIN_OFF_THE_TEAM, actors: everybodyActs },
          ASKED,
          said(ADMIN),
        ),
      ).toThrow(/Only team members can resolve this request/);
    });
  });

  describe('the people who wrote in it', () => {
    const ANA = UserId.of('user_2');
    const BEN = UserId.of('user_3');
    const CY = UserId.of('user_4');

    it('counts every author and co-author of a person note', () => {
      const coWritten = { ...newNote, voice: Voice.person(ANA, [BEN]) };
      const task = added()
        .receiveMessage(null, coWritten, null, senderOf(coWritten, ACTING))
        .notedByStation(newNote);

      expect(task.wroteIn(ANA)).toBe(true);
      expect(task.wroteIn(BEN)).toBe(true);
      expect(task.wroteIn(CY)).toBe(false);
    });

    it('lets a person who wrote follow it while someone else is the assignee', () => {
      const fromCy = { ...newNote, voice: Voice.person(CY) };
      const task = added().receiveMessage(
        null,
        fromCy,
        null,
        senderOf(fromCy, ACTING),
      );

      expect(
        task.conversationStandingOf({
          person: CY,
          team: TeamStanding.of({
            seesTeam: true,
            actsOnTeam: true,
            memberOfTeam: true,
          }),
          actors: everybodyActs,
        }),
      ).toBe('following');
      expect(
        task.conversationStandingOf({
          person: UserId.of('user_1'),
          team: TeamStanding.of({
            seesTeam: true,
            actsOnTeam: true,
            memberOfTeam: true,
          }),
          actors: everybodyActs,
        }),
      ).toBe('assignee');
    });
  });

  describe('reading what was put to a person', () => {
    const READ = new Date('2026-08-29T12:30:00.000Z');
    const READER = UserId.of('user_1');
    const asked = () => added().askedAbout(newNote, null);

    it('leaves an ask unread until the person opens it', () => {
      expect(asked().notes[0]?.unread).toBe(true);
    });

    it('marks it read when they do', () => {
      expect(
        asked().read(NotePosition.of(0), READ, READER).notes[0]?.readAt,
      ).toEqual(READ);
    });

    it('says a conversation has something unseen, until it is read', () => {
      expect(asked().unreadFrom(NotePosition.of(0))).toBe(true);
      expect(
        asked()
          .read(NotePosition.of(0), READ, READER)
          .unreadFrom(NotePosition.of(0)),
      ).toBe(false);
    });

    it('leaves what was already read when it was first read', () => {
      const read = asked().read(NotePosition.of(0), READ, READER);

      expect(
        read.read(
          NotePosition.of(0),
          new Date('2026-08-29T13:00:00.000Z'),
          UserId.of('user_2'),
        ).notes[0],
      ).toMatchObject({ readAt: READ, readBy: READER });
    });

    it('reads the whole conversation, not only the note it opens with', () => {
      const carried = asked()
        .answerAs(OWNER, NotePosition.of(0), {
          ...newNote,
          voice: Voice.person(UserId.of('user_1')),
        })
        .askedAbout(newNote, null)
        .read(NotePosition.of(0), READ, READER);

      expect(carried.notes.map((note) => note.unread)).toEqual([
        false,
        false,
        false,
      ]);
    });

    it('is unread again when the station asks something new', () => {
      const again = asked()
        .read(NotePosition.of(0), READ, READER)
        .answerAs(OWNER, NotePosition.of(0), {
          ...newNote,
          voice: Voice.person(UserId.of('user_1')),
        })
        .askedAbout(newNote, null);

      expect(again.notes[2]?.unread).toBe(true);
    });

    it('will not read a conversation that does not begin there', () => {
      expect(() => asked().read(NotePosition.of(1), READ, READER)).toThrow(
        InvalidTaskTransitionError,
      );
    });
  });

  describe('a message to the agent of the run', () => {
    const here = StationId.of('station_1');
    const TURN = RunId.of('run_turn');
    const aloud = {
      ...newNote,
      line: LINE,
      voice: Voice.person(UserId.of('user_1')),
    };
    const holding = { ...aloud, body: TaskNoteBody.of('Hold on.') };
    const holdStart = {
      id: HoldId.of('hold_1'),
      members: TeamMembers.of([OWNER.person]),
      line: LINE,
      currentRunStarted: true,
      at: NOW,
    };
    const lastPositionIn = (task: Task) =>
      NotePosition.of(task.notes.length - 1);
    const driven = () => {
      const turn = added()
        .assignRun(RUN, LINE)
        .heldOnMessage(RUN, holdStart, holding, here, OWNER)
        .assignRun(TURN, LINE);

      return turn.acknowledgeUpTo(TURN, lastPositionIn(turn), NOW);
    };
    const receivedBy = (task: Task) =>
      task.receiveMessage(TURN, aloud, here, senderOf(aloud, ACTING));

    it('joins the trail where the task still is', () => {
      const received = receivedBy(driven());

      expect(lastOf(received)?.kind).toBe('message');
      expect(lastOf(received)?.body.value).toBe('Reproduced on restart.');
    });

    it('waits to be acknowledged', () => {
      expect(receivedBy(driven()).unacknowledged).toHaveLength(1);
    });

    it('is acknowledged once the agent has got it', () => {
      const received = receivedBy(driven());
      received.pullEvents();
      const got = received.acknowledgeUpTo(TURN, lastPositionIn(received), NOW);

      expect(got.unacknowledged).toHaveLength(0);
      expect(got.pullEvents().map((each) => each.kind)).toEqual([
        'task.notes-acknowledged',
      ]);
    });

    it('is acknowledged only by the run that works the task', () => {
      const received = receivedBy(driven());

      expect(
        received.acknowledgeUpTo(
          RunId.of('run_gone'),
          lastPositionIn(received),
          NOW,
        ).unacknowledged,
      ).toHaveLength(1);
    });

    it('will not go to a station the task has left', () => {
      const moved = added().react(
        LINE,
        StationId.of('station_2'),
        TaskRank.of('m'),
        newNote,
      );

      expect(() =>
        moved.receiveMessage(null, aloud, here, senderOf(aloud, ACTING)),
      ).toThrow(InvalidTaskTransitionError);
    });

    it('leaves the notes of a station out of what is unacknowledged', () => {
      expect(added().askedAbout(newNote, null).unacknowledged).toHaveLength(0);
    });

    it('sends a task finished at a worked station back to work there when a person speaks in its run', () => {
      const finished = added()
        .assignRun(RUN, LINE)
        .finishHere(RUN, LINE, newNote);

      expect(finished.wantsRun(LINE)).toBe(false);

      const received = finished.receiveMessage(
        RUN,
        aloud,
        here,
        senderOf(aloud, ACTING),
      );

      expect(received.finished).toBe(false);
      expect(received.stationId).toEqual(here);
      expect(received.wantsRun(LINE)).toBe(true);
      expect(received.unacknowledged.map((note) => note.body.value)).toEqual([
        'Reproduced on restart.',
      ]);
    });

    it('refuses a message that puts the task on hold, the running run’s or the last run’s of an idle task, which only heldOnMessage takes', () => {
      const running = added().assignRun(RUN, LINE);
      const idle = running.leaveRun(RUN, NOW);

      for (const task of [running, idle]) {
        expect(() =>
          task.receiveMessage(RUN, aloud, here, senderOf(aloud, ACTING)),
        ).toThrow(InvalidTaskTransitionError);
      }
    });

    it('tells that a person sent a finished task back, after the run that they sent a message in', () => {
      const received = added()
        .assignRun(RUN, LINE)
        .finishHere(RUN, LINE, newNote)
        .receiveMessage(RUN, aloud, here, senderOf(aloud, ACTING));

      expect(actsOf(received)).toEqual([
        { action: 'sent-back', by: 'user_1', after: 'run_1' },
      ]);
    });

    it('names the run that the message to the task, not to a run, sends back', () => {
      const received = added()
        .assignRun(RUN, LINE)
        .finishHere(RUN, LINE, { ...newNote, voice: Voice.station(RUN) })
        .receiveMessage(null, aloud, null, senderOf(aloud, ACTING), RUN);

      expect(actsOf(received)).toEqual([
        { action: 'sent-back', by: 'user_1', after: 'run_1' },
      ]);
    });

    it('names the run the message is for over the last one', () => {
      const received = added()
        .assignRun(RUN, LINE)
        .finishHere(RUN, LINE, newNote)
        .receiveMessage(
          RUN,
          aloud,
          here,
          senderOf(aloud, ACTING),
          RunId.of('run_2'),
        );

      expect(actsOf(received)).toEqual([
        { action: 'sent-back', by: 'user_1', after: 'run_1' },
      ]);
    });

    it('does not count a message to a task on hold as sending it back', () => {
      const held = added()
        .assignRun(RUN, LINE)
        .heldOnMessage(
          RUN,
          {
            id: HoldId.of('hold_1'),
            members: TeamMembers.of([OWNER.person]),
            line: LINE,
            currentRunStarted: true,
            at: NOW,
          },
          { ...ownersNote, line: LINE },
          HERE,
          OWNER,
        );
      held.pullEvents();

      const received = held.receiveMessage(null, aloud, null, OWNER);

      expect(received.notes).toHaveLength(held.notes.length + 1);
      expect(actsOf(received)).toEqual([]);
    });

    it('names the message that sent a finished task back (DOP-31)', () => {
      const received = added()
        .assignRun(RUN, LINE)
        .finishHere(RUN, LINE, newNote)
        .receiveMessage(RUN, aloud, here, senderOf(aloud, ACTING));
      const message = received.notes[received.notes.length - 1];

      expect(message.kind).toBe('message');
      expect(saidOf(received)).toEqual([message.position.value]);
    });

    it('tells that a person answered what the task was waiting on', () => {
      const received = added()
        .askedAbout(newNote, null)
        .receiveMessage(RUN, aloud, here, senderOf(aloud, ACTING));

      expect(actsOf(received)).toEqual([
        { action: 'answered', by: 'user_1', after: null },
      ]);
    });

    it('keeps a task waiting on a person when a message there is not an answer', () => {
      const asked = driven().clearFor(
        ApprovalSubject.toolCall(
          ToolCall.of(Tool.of('linear.comment'), ToolInputs.of({ body: 'x' })),
        ),
        ApprovalNeeded.of('linear.comment', 'It posts publicly.'),
        { ...newNote, voice: Voice.station(TURN) },
        TURN,
        null,
      ).task;
      const received = receivedBy(asked);

      expect(received.awaitingReview).toBe(true);
      expect(received.wantsRun(LINE)).toBe(false);
    });
  });

  describe('replying to a review comment on the pull request', () => {
    const reviewComment = {
      ...newNote,
      voice: Voice.world(),
      anchor: Anchor.of({
        body: 'pin this.',
        path: 'compose.yml',
        from: 22,
        reviewComment: 'PRRC_kwDO',
        pullRequest: 'https://github.com/acme/widgets/pull/7',
      }),
    };

    const opened = () =>
      added()
        .assignRun(RUN, LINE)
        .recordPullRequest(
          RUN,
          PullRequestUrl.of('https://github.com/acme/widgets/pull/7'),
          NOW,
          LINE,
        );

    it('offers what nobody has answered, and nothing else', () => {
      const received = happenedOn(added(), reviewComment);

      expect(received.openReviewComments.map((each) => each.at.value)).toEqual([
        0,
      ]);
      expect(added().askedAbout(newNote, null).openReviewComments).toEqual([]);
    });

    it('records the reply, and marks the review comment answered', () => {
      const replied = happenedOn(
        opened(),
        reviewComment,
      ).recordReviewCommentReply(RUN, HERE, NotePosition.of(0), newNote);

      expect(replied.notes[0]?.answeredAt).toEqual(NOW);
      expect(replied.openReviewComments).toEqual([]);
      expect(replied.notes[1]?.kind).toBe('message');
      expect(replied.notes[1]?.voice.isStation).toBe(true);
    });

    it('replies on the pull request the review comment was made on', () => {
      const docs = PullRequestUrl.of('https://github.com/acme/docs/pull/3');
      const toReply = happenedOn(
        opened().recordPullRequest(RUN, docs, NOW, LINE),
        {
          ...reviewComment,
          anchor: Anchor.of({
            body: 'say why.',
            path: 'guide.md',
            reviewComment: 'PRRC_docs',
            pullRequest: docs.value,
          }),
        },
      ).reviewCommentToReplyFrom(RUN, HERE, NotePosition.of(0));

      expect(toReply.pullRequest).toEqual(docs);
      expect(toReply.repository).toEqual(Repository.of('acme/docs'));
    });

    it('will not guess the pull request of a review comment that names none', () => {
      const unnamed = happenedOn(opened(), {
        ...reviewComment,
        anchor: Anchor.of({
          body: 'pin this.',
          path: 'compose.yml',
          reviewComment: 'PRRC_kwDO',
        }),
      });

      expect(() =>
        unnamed.reviewCommentToReplyFrom(RUN, HERE, NotePosition.of(0)),
      ).toThrow(NoRepositoryError);
    });

    it('leaves the reply out of what is unacknowledged', () => {
      const replied = happenedOn(opened(), reviewComment)
        .acknowledgeUpTo(RUN, NotePosition.of(0), NOW)
        .recordReviewCommentReply(RUN, HERE, NotePosition.of(0), newNote);

      expect(replied.unacknowledged).toEqual([]);
    });

    it('will not reply to a review comment twice, or to one that was never made', () => {
      const replied = happenedOn(
        opened(),
        reviewComment,
      ).recordReviewCommentReply(RUN, HERE, NotePosition.of(0), newNote);

      expect(() =>
        replied.recordReviewCommentReply(
          RUN,
          HERE,
          NotePosition.of(0),
          newNote,
        ),
      ).toThrow(InvalidTaskTransitionError);
      expect(() =>
        opened().recordReviewCommentReply(
          RUN,
          HERE,
          NotePosition.of(0),
          newNote,
        ),
      ).toThrow(InvalidTaskTransitionError);
    });

    it('will not answer from a station the task has left', () => {
      const received = happenedOn(opened(), reviewComment);

      expect(() =>
        received.reviewCommentToReplyFrom(
          RUN,
          StationId.of('station_2'),
          NotePosition.of(0),
        ),
      ).toThrow(InvalidTaskTransitionError);
      expect(() =>
        received.reviewCommentToReplyFrom(RUN, null, NotePosition.of(0)),
      ).toThrow(InvalidTaskTransitionError);
    });

    it('will not answer where there is no pull request to answer on', () => {
      expect(() =>
        happenedOn(
          added().assignRun(RUN, LINE),
          reviewComment,
        ).reviewCommentToReplyFrom(RUN, HERE, NotePosition.of(0)),
      ).toThrow(NoRepositoryError);
    });

    it('answers only for its current run', () => {
      const received = happenedOn(opened(), reviewComment);

      expect(() =>
        received.reviewCommentToReplyFrom(
          RunId.of('run_2'),
          HERE,
          NotePosition.of(0),
        ),
      ).toThrow(InvalidTaskTransitionError);
      expect(() =>
        received.recordReviewCommentReply(
          RunId.of('run_2'),
          HERE,
          NotePosition.of(0),
          newNote,
        ),
      ).toThrow(InvalidTaskTransitionError);
    });

    it('names the pull request, its repository and the review comment it replies to', () => {
      const answering = happenedOn(
        opened(),
        reviewComment,
      ).reviewCommentToReplyFrom(RUN, HERE, NotePosition.of(0));

      expect(answering.repository.value).toBe('acme/widgets');
      expect(answering.reviewComment.value).toBe('PRRC_kwDO');
    });
  });

  describe('what it rejects', () => {
    it('will not be put to a person twice over', () => {
      expect(() =>
        added().askedAbout(newNote, null).askedAbout(newNote, null),
      ).toThrow(InvalidTaskTransitionError);
    });

    it('will not close a conversation that nothing opened', () => {
      expect(() => added().closeConversation(newNote)).toThrow(
        InvalidTaskTransitionError,
      );
    });

    it('will not close the same conversation twice', () => {
      expect(() =>
        added()
          .askedAbout(newNote, null)
          .closeConversation(newNote)
          .closeConversation(newNote),
      ).toThrow(InvalidTaskTransitionError);
    });

    it('will not be taken up while a person is asked, once finished, or where nothing runs', () => {
      expect(() =>
        added().askedAbout(newNote, null).assignRun(RUN, LINE),
      ).toThrow(InvalidTaskTransitionError);
      expect(() =>
        added()
          .react(LINE, StationId.of('completed_1'), TaskRank.of('m'), newNote)
          .assignRun(RUN, LINE),
      ).toThrow(InvalidTaskTransitionError);
      expect(() =>
        added()
          .react(LINE, StationId.of('station_0'), TaskRank.of('m'), newNote)
          .assignRun(RUN, LINE),
      ).toThrow(InvalidTaskTransitionError);
    });

    it('will not be taken up by a second run while it has a current run', () => {
      expect(() =>
        added()
          .assignRun(RunId.of('run_1'), LINE)
          .assignRun(RunId.of('run_2'), LINE),
      ).toThrow(InvalidTaskTransitionError);
    });

    it('will not be passed to the station it is already at', () => {
      expect(() =>
        added().react(
          LINE,
          StationId.of('station_1'),
          TaskRank.of('m'),
          newNote,
        ),
      ).toThrow(InvalidTaskTransitionError);
    });

    it('will not answer a conversation that has already closed', () => {
      const carried = added()
        .askedAbout(newNote, null)
        .react(LINE, StationId.of('station_2'), TaskRank.of('m'), newNote)
        .askedAbout(newNote, null);

      expect(() =>
        carried.answerAs(OWNER, NotePosition.of(0), ownersNote),
      ).toThrow(InvalidTaskTransitionError);
      expect(
        carried.answerAs(OWNER, NotePosition.of(2), ownersNote).notes,
      ).toHaveLength(4);
    });

    it('will not be moved to the station it is already at', () => {
      expect(() =>
        added().react(
          LINE,
          StationId.of('station_1'),
          TaskRank.of('m'),
          newNote,
        ),
      ).toThrow(InvalidTaskTransitionError);
    });

    it('is finished once a run has nothing further to do with it', () => {
      const ended = added().assignRun(RUN, LINE).finishHere(RUN, LINE, newNote);

      expect(ended.finished).toBe(true);
      expect(ended.currentRunId).toBeNull();
      expect(
        happenedOn(ended, { ...newNote, line: LINE, voice: Voice.world() })
          .finished,
      ).toBe(false);
    });

    it('finishes the task when it is moved to the end of the line', () => {
      const landed = added().react(
        LINE,
        StationId.of('completed_1'),
        TaskRank.of('m'),
        newNote,
      );

      expect(landed.finished).toBe(true);
      expect(landed.currentRunId).toBeNull();
    });

    it('is unfinished again once a person answers what was put to them', () => {
      const asked = added()
        .assignRun(RUN, LINE)
        .finishHere(RUN, LINE, newNote)
        .askedAbout(newNote, null);

      expect(
        asked.answerAs(OWNER, NotePosition.of(1), {
          ...newNote,
          line: LINE,
          voice: Voice.person(UserId.of('user_1')),
        }).finished,
      ).toBe(false);
    });
  });

  describe('detaching a run', () => {
    const detached = (task: Task) =>
      task
        .pullEvents()
        .filter((each) => each.kind === 'task.run-detached')
        .map((each) => instanceOf(TaskRunDetached, each).runId);

    const assigned = () => {
      const task = added().assignRun(RUN, LINE);
      task.pullEvents();
      return task;
    };

    it('detaches its current run when moved by hand', () => {
      expect(
        detached(
          assigned().moveTo(
            LINE,
            StationId.of('station_0'),
            TaskRank.of('m'),
            newNote,
            { mover: UserId.of('user_1') },
          ),
        ),
      ).toEqual([RUN]);
    });

    it('says when it is deleted whether it was completed', () => {
      const saidCompleted = (task: Task) =>
        task
          .deleted(LINE, NOW)
          .pullEvents()
          .flatMap((each) =>
            each instanceof TaskDeleted ? [each.completed] : [],
          );

      expect(saidCompleted(added())).toEqual([false]);
      expect(
        saidCompleted(
          added().moveTo(LINE, LINE.completed.id, TaskRank.of('m'), newNote, {
            mover: UserId.of('user_1'),
          }),
        ),
      ).toEqual([true]);
    });

    it('detaches its current run when deleted', () => {
      const gone = assigned().deleted(LINE, NOW);

      expect(gone.currentRunId).toBeNull();
      expect(detached(gone)).toEqual([RUN]);
    });

    it('detaches nothing when it has no current run', () => {
      expect(
        detached(
          added().react(
            LINE,
            StationId.of('station_2'),
            TaskRank.of('m'),
            newNote,
          ),
        ),
      ).toEqual([]);
      expect(detached(added().deleted(LINE, NOW))).toEqual([]);
    });

    it('detaches nothing when its current run passes it on', () => {
      expect(
        detached(
          assigned().passedOn(
            RUN,
            LINE,
            StationId.of('station_2'),
            TaskRank.of('m'),
            newNote,
          ),
        ),
      ).toEqual([]);
    });
  });

  describe('opening a pull request', () => {
    const url = PullRequestUrl.of('https://github.com/acme/widgets/pull/7');

    it('is opened only for its current run', () => {
      expect(() => added().recordPullRequest(RUN, url, NOW, LINE)).toThrow(
        InvalidTaskTransitionError,
      );
      expect(() =>
        added()
          .assignRun(RUN, LINE)
          .recordPullRequest(RunId.of('run_2'), url, NOW, LINE),
      ).toThrow(InvalidTaskTransitionError);
      expect(
        added().assignRun(RUN, LINE).recordPullRequest(RUN, url, NOW, LINE)
          .pullRequests,
      ).toEqual([url]);
    });

    it('was opened before a time only where it opened earlier, as a run that started then saw it (R11-P1-90)', () => {
      const opened = added()
        .assignRun(RUN, LINE)
        .recordPullRequest(RUN, url, NOW, LINE);

      expect(added().openedAPullRequestBefore(NOW)).toBe(false);
      expect(opened.openedAPullRequestBefore(NOW)).toBe(false);
      expect(opened.openedAPullRequestBefore(new Date(NOW.getTime() + 1))).toBe(
        true,
      );
    });

    describe('whose outcome Spotlight did not learn (R11-P2-96)', () => {
      const widgets = Repository.of('acme/widgets');
      const working = () => added().assignRun(RUN, LINE);
      const opening = {
        repository: widgets,
        title: 'Fix the queue',
        startedAt: NOW,
      };
      const minutes = (count: number) =>
        new Date(NOW.getTime() + count * 60_000);
      const newest = (over: Partial<BranchPullRequest> = {}) => ({
        url,
        open: true,
        openedAt: minutes(1),
        base: null,
        title: 'Fix the queue',
        authorIsBot: true,
        ...over,
      });

      it('takes the one a bot opened as asked as the run’s, and records it', () => {
        const reconciled = working().reconcileOpening(
          RUN,
          opening,
          { newest: newest() },
          NOW,
          LINE,
        );

        expect(reconciled.kind).toBe('opened');
        expect(
          reconciled.kind === 'opened' && reconciled.task.pullRequests,
        ).toEqual([url]);
      });

      it('takes one opened a little before the claim, as GitHub’s clock may differ', () => {
        expect(
          working().reconcileOpening(
            RUN,
            opening,
            { newest: newest({ openedAt: minutes(-1) }) },
            NOW,
            LINE,
          ).kind,
        ).toBe('opened');
      });

      it('finds nothing opened where GitHub has none, or only a closed one older than the claim', () => {
        const task = working();

        expect(
          task.reconcileOpening(RUN, opening, { newest: null }, NOW, LINE),
        ).toEqual({ kind: 'not-opened' });
        expect(
          task.reconcileOpening(
            RUN,
            opening,
            { newest: newest({ openedAt: minutes(-10), open: false }) },
            NOW,
            LINE,
          ),
        ).toEqual({ kind: 'not-opened' });
      });

      it('stays unknown for an older one still open', () => {
        expect(
          working().reconcileOpening(
            RUN,
            opening,
            { newest: newest({ openedAt: minutes(-10) }) },
            NOW,
            LINE,
          ),
        ).toEqual({ kind: 'unknown' });
      });

      it('asks for the newest one from the branch before it can tell', () => {
        expect(
          working().reconcileOpening(RUN, opening, null, NOW, LINE),
        ).toEqual({ kind: 'look-up' });
      });

      it('has an edit of the one it has sent again, whatever GitHub shows', () => {
        const owning = working().recordPullRequest(RUN, url, NOW, LINE);

        for (const lookedUp of [null, { newest: newest() }]) {
          expect(
            owning.reconcileOpening(RUN, opening, lookedUp, NOW, LINE),
          ).toEqual({ kind: 'not-opened' });
        }
      });

      it('stays unknown for a newer one that is not as the run asked', () => {
        const task = Task.rehydrate({
          ...added(),
          base: Branch.of('release/1.2'),
        }).assignRun(RUN, LINE);

        for (const other of [
          newest({ authorIsBot: false, base: 'release/1.2' }),
          newest({ title: 'Fix the docs', base: 'release/1.2' }),
          newest({ base: 'main' }),
          newest({ open: false, base: 'release/1.2' }),
          newest({
            url: PullRequestUrl.of('https://github.com/acme/docs/pull/7'),
            base: 'release/1.2',
          }),
        ]) {
          expect(
            task.reconcileOpening(RUN, opening, { newest: other }, NOW, LINE),
          ).toEqual({ kind: 'unknown' });
        }
        expect(
          task.reconcileOpening(
            RUN,
            opening,
            { newest: newest({ base: 'release/1.2' }) },
            NOW,
            LINE,
          ).kind,
        ).toBe('opened');
      });
    });

    describe('that GitHub’s API limit held', () => {
      const widgets = Repository.of('acme/widgets');

      it('is opened once the limit resets, though the run ended', () => {
        const ended = added().assignRun(RUN, LINE).leaveRun(RUN, NOW);

        expect(ended.currentRunId).toBeNull();
        expect(ended.takesHeldPullRequestIn(widgets)).toBe(true);

        const opened = ended.heldPullRequestOpened(url, NOW, LINE);

        expect(opened.pullRequests).toEqual([url]);
        expect(
          opened
            .pullEvents()
            .filter((each) => each.kind === 'task.pull-request-opened'),
        ).toHaveLength(1);
      });

      it('is not opened once the task finished', () => {
        const finished = added()
          .assignRun(RUN, LINE)
          .finishHere(RUN, LINE, newNote);

        expect(finished.takesHeldPullRequestIn(widgets)).toBe(false);
        expect(() => finished.heldPullRequestOpened(url, NOW, LINE)).toThrow(
          InvalidTaskTransitionError,
        );
      });

      it('is not opened where the task has one in the repository', () => {
        const owning = added()
          .assignRun(RUN, LINE)
          .recordPullRequest(RUN, url, NOW, LINE);
        const other = PullRequestUrl.of(
          'https://github.com/acme/widgets/pull/9',
        );

        expect(owning.takesHeldPullRequestIn(widgets)).toBe(false);
        expect(owning.takesHeldPullRequestIn(Repository.of('acme/docs'))).toBe(
          true,
        );
        expect(() => owning.heldPullRequestOpened(other, NOW, LINE)).toThrow(
          InvalidTaskTransitionError,
        );
      });

      it('is not opened for a task that reviews another’s', () => {
        const reviewing = added().reviews(url, { outside: false }, LINE, NOW);

        expect(reviewing.takesHeldPullRequestIn(widgets)).toBe(false);
        expect(() => reviewing.heldPullRequestOpened(url, NOW, LINE)).toThrow(
          InvalidTaskTransitionError,
        );
      });
    });

    describe('in several repositories', () => {
      const docs = PullRequestUrl.of('https://github.com/acme/docs/pull/3');
      const opened = () =>
        added()
          .assignRun(RUN, LINE)
          .recordPullRequest(RUN, url, NOW, LINE)
          .recordPullRequest(RUN, docs, NOW, LINE);

      it('holds one for each repository, the first opened first', () => {
        const task = opened();

        expect(task.pullRequests).toEqual([url, docs]);
      });

      it('finds each by its repository', () => {
        const task = opened();

        expect(task.pullRequestIn(Repository.of('acme/docs'))).toEqual(docs);
        expect(task.pullRequestIn(Repository.of('acme/widgets'))).toEqual(url);
        expect(task.pullRequestIn(Repository.of('acme/api'))).toBeNull();
      });

      it('edits the one in a repository and opens one in a repository without one', () => {
        const task = added()
          .assignRun(RUN, LINE)
          .recordPullRequest(RUN, url, NOW, LINE);

        expect(task.pullRequestStep(Repository.of('acme/widgets'))).toEqual({
          kind: 'edit',
          pullRequest: url,
        });
        expect(task.pullRequestStep(Repository.of('acme/docs'))).toEqual({
          kind: 'open',
        });
      });

      it('keeps the first where a second is opened in the same repository', () => {
        const task = opened().recordPullRequest(
          RUN,
          PullRequestUrl.of('https://github.com/acme/docs/pull/4'),
          NOW,
          LINE,
        );

        expect(task.pullRequests).toEqual([url, docs]);
      });

      describe('once one closed', () => {
        const next = PullRequestUrl.of(
          'https://github.com/acme/widgets/pull/8',
        );
        const widgets = Repository.of('acme/widgets');
        const closed = (merged: boolean) =>
          added()
            .assignRun(RUN, LINE)
            .recordPullRequest(RUN, url, NOW, LINE)
            .pullRequestClosed(url, NOW, NOTHING_HELD, merged);

        it('counts as merged once a merge follows the close, as when its reopen was lost', () => {
          const merged = closed(false).pullRequestClosed(
            url,
            NOW,
            NOTHING_HELD,
            true,
          );

          expect(merged.pullRequestIn(widgets)).toEqual(url);
          expect(merged.abandonedPullRequests).toEqual([]);
        });

        it('stays merged when an earlier close arrives after the merge', () => {
          const merged = closed(true);

          expect(merged.pullRequestClosed(url, NOW, NOTHING_HELD, false)).toBe(
            merged,
          );
        });

        it('tells of a close once, and takes a later close only as the time it last closed', () => {
          const later = new Date(NOW.getTime() + 60_000);
          const once = closed(false);
          const told = once
            .pullEvents()
            .filter((each) => each.kind === 'task.pull-request-closed');

          expect(told).toEqual([
            expect.objectContaining({ taskId: once.id, url }),
          ]);

          const again = once.pullRequestClosed(url, later, NOTHING_HELD);

          expect(again.ownedPullRequests[0]?.closedAt).toEqual(later);
          expect(again.pullEvents()).toEqual([]);
        });

        it('opens a new one where it was closed without merging', () => {
          expect(closed(false).pullRequestIn(widgets)).toBeNull();
          expect(closed(false).pullRequestStep(widgets)).toEqual({
            kind: 'open',
          });
        });

        it('records the new one beside the one closed without merging, and edits it from then on', () => {
          const task = closed(false);
          task.pullEvents();
          const reopened = task.recordPullRequest(RUN, next, NOW, LINE);

          expect(reopened.pullRequests).toEqual([url, next]);
          expect(reopened.openPullRequests).toEqual([next]);
          expect(reopened.pullRequestStep(widgets)).toEqual({
            kind: 'edit',
            pullRequest: next,
          });
          expect(
            reopened
              .pullEvents()
              .filter((each) => each.kind === 'task.pull-request-opened'),
          ).toHaveLength(1);
        });

        it('never records the one closed without merging a second time', () => {
          const task = closed(false);

          expect(
            task.recordPullRequest(RUN, url, NOW, LINE).pullRequests,
          ).toEqual([url]);
        });

        it('edits a merged one rather than opening another', () => {
          expect(closed(true).pullRequestStep(widgets)).toEqual({
            kind: 'edit',
            pullRequest: url,
          });
          expect(
            closed(true).recordPullRequest(RUN, next, NOW, LINE).pullRequests,
          ).toEqual([url]);
        });

        it('names only pull requests all closed without merging as abandoned', () => {
          expect(closed(false).abandonedPullRequests).toEqual([url]);
          expect(closed(true).abandonedPullRequests).toEqual([]);
          expect(
            closed(false).recordPullRequest(RUN, next, NOW, LINE)
              .abandonedPullRequests,
          ).toEqual([]);
          expect(added().abandonedPullRequests).toEqual([]);
        });

        it('loads a closed one beside a newer one a person opened on its branch, and closes the newer one when it merges', () => {
          const onWidgets = lineMapOf({
            id: LINE.id,
            workspaceId: LINE.workspaceId,
            teamId: LINE.teamId,
            key: LINE.key,
            name: LINE.name,
            stations: LINE.stations,
            repositories: [repositoryOf(widgets)],
          });
          const linked = closed(false).recordBranchPullRequest(
            { url: next, open: true },
            NOW,
            onWidgets,
          );
          const stored = Task.rehydrate({
            ...linked,
            ownedPullRequests: [
              OwnedPullRequest.of(url, NOW, NOW),
              OwnedPullRequest.of(next, NOW),
            ],
          });

          expect(linked.pullRequests).toEqual([url, next]);
          expect(stored.pullRequestIn(widgets)).toEqual(next);

          const merged = stored.pullRequestClosed(
            next,
            NOW,
            NOTHING_HELD,
            true,
          );

          expect(merged.openPullRequests).toEqual([]);
          expect(merged.pullRequestIn(widgets)).toEqual(next);
          expect(merged.abandonedPullRequests).toEqual([]);
          expect(() =>
            Task.rehydrate({
              ...merged,
              ownedPullRequests: merged.ownedPullRequests,
            }),
          ).not.toThrow();
        });

        it('takes the old one back once a person reopens it beside the new one', () => {
          const both = closed(false)
            .recordPullRequest(RUN, next, NOW, LINE)
            .pullRequestReopened(url, null);

          expect(both.openPullRequests).toEqual([url, next]);
          // A push adds to the newest one, and only in its own repository.
          expect(both.openPullRequestIn(widgets)).toEqual(next);
          expect(
            both.openPullRequestIn(Repository.of('acme/others')),
          ).toBeNull();
          expect(both.pullRequestStep(widgets)).toEqual({
            kind: 'edit',
            pullRequest: next,
          });
          expect(() => Task.rehydrate({ ...both })).not.toThrow();
        });

        it('names a repository whose pull requests were all closed without merging as abandoned, whatever another repository holds', () => {
          const docs = PullRequestUrl.of('https://github.com/acme/docs/pull/3');
          const task = closed(true)
            .recordPullRequest(RUN, docs, NOW, LINE)
            .pullRequestClosed(docs, NOW, NOTHING_HELD);

          expect(task.abandonedPullRequests).toEqual([docs]);
          expect(
            task.recordPullRequest(
              RUN,
              PullRequestUrl.of('https://github.com/acme/docs/pull/4'),
              NOW,
              LINE,
            ).abandonedPullRequests,
          ).toEqual([]);
        });
      });

      it('is never stored twice, or beside one it reviews', () => {
        const task = added();

        expect(() =>
          Task.rehydrate({
            ...task,
            ownedPullRequests: [
              OwnedPullRequest.of(url, NOW),
              OwnedPullRequest.of(
                PullRequestUrl.of('https://github.com/Acme/Widgets/pull/7'),
                NOW,
              ),
            ],
          }),
        ).toThrow(InconsistentStateError);
        expect(() =>
          Task.rehydrate({
            ...task,
            ownedPullRequests: [
              OwnedPullRequest.of(url, NOW, NOW),
              OwnedPullRequest.of(
                PullRequestUrl.of('https://github.com/Acme/Widgets/pull/9'),
                NOW,
              ),
            ],
          }),
        ).not.toThrow();
        expect(() =>
          Task.rehydrate({
            ...task,
            reviewedPullRequest: ReviewedPullRequest.of(url, {
              outside: false,
            }),
            ownedPullRequests: [OwnedPullRequest.of(docs, NOW)],
          }),
        ).toThrow(InconsistentStateError);
      });

      it('holds a move only while one of its pull requests is neither closed nor routed', () => {
        const task = added();
        const holding = (...owned: OwnedPullRequest[]) =>
          Task.rehydrate({
            ...task,
            ownedPullRequests: owned,
            pullRequestsHeldMove: DeferredMove.moveTo(
              StationId.of('station_2'),
            ),
          });

        expect(() =>
          holding(
            OwnedPullRequest.of(url, NOW),
            OwnedPullRequest.of(docs, NOW),
          ),
        ).not.toThrow();
        expect(() =>
          holding(
            OwnedPullRequest.of(url, NOW, null, true),
            OwnedPullRequest.of(docs, NOW, NOW),
          ),
        ).toThrow(InconsistentStateError);
        expect(() => holding()).toThrow(InconsistentStateError);
      });

      it('keeps a pull request routed but not closed out of the open ones it holds a move for, yet open for review', () => {
        const task = Task.rehydrate({
          ...added(),
          ownedPullRequests: [
            OwnedPullRequest.of(url, NOW, null, true),
            OwnedPullRequest.of(docs, NOW),
          ],
        });

        expect(task.openPullRequests).toEqual([url, docs]);
        expect(task.keepsUnsettledPullRequestBeside(docs)).toBe(false);
        expect(task.keepsUnsettledPullRequestBeside(url)).toBe(true);
      });

      it('keeps a later one when its mark moves to another task', () => {
        const task = opened().releaseMark(Mark.pullRequest(docs));

        expect(task.pullRequestIn(Repository.of('acme/docs'))).toEqual(docs);
      });

      it('still closes a pull request whose mark moved to another task', () => {
        const task = opened()
          .releaseMark(Mark.pullRequest(docs))
          .pullRequestClosed(docs, NOW, NOTHING_HELD);

        expect(task.openPullRequests).toEqual([url]);
      });

      it('keeps an open pull request beside the one that closes, whether its close is recorded or not', () => {
        const task = opened();

        expect(task.keepsUnsettledPullRequestBeside(url)).toBe(true);
        expect(
          task
            .pullRequestClosed(docs, NOW, NOTHING_HELD)
            .keepsUnsettledPullRequestBeside(url),
        ).toBe(false);
        expect(
          task
            .pullRequestClosed(docs, NOW, NOTHING_HELD)
            .pullRequestClosed(url, NOW, NOTHING_HELD)
            .keepsUnsettledPullRequestBeside(url),
        ).toBe(false);
      });

      it('takes no pull request of a mark it did not open as its own', () => {
        const task = added()
          .assignRun(RUN, LINE)
          .markedBy(Mark.pullRequest(docs), NOW);

        expect(task.pullRequests).toEqual([]);
        expect(task.pullRequestStep(Repository.of('acme/docs'))).toEqual({
          kind: 'open',
        });
      });

      it('finds one whatever the letter case of the repository name', () => {
        expect(opened().pullRequestIn(Repository.of('Acme/Docs'))).toEqual(
          docs,
        );
      });

      it('knows which of its pull requests are still open', () => {
        const task = opened();

        expect(task.openPullRequests).toEqual([url, docs]);
        expect(
          task.pullRequestClosed(url, NOW, NOTHING_HELD).openPullRequests,
        ).toEqual([docs]);
        expect(
          task
            .pullRequestClosed(url, NOW, NOTHING_HELD)
            .pullRequestClosed(docs, NOW, NOTHING_HELD).openPullRequests,
        ).toEqual([]);
      });

      it('ignores a close of a pull request it does not own', () => {
        const task = opened();

        expect(
          task.pullRequestClosed(
            PullRequestUrl.of('https://github.com/acme/other/pull/1'),
            NOW,
            NOTHING_HELD,
          ),
        ).toBe(task);
      });

      it('counts a pull request open again once it reopens', () => {
        const task = opened()
          .pullRequestClosed(url, NOW, NOTHING_HELD)
          .pullRequestClosed(docs, NOW, NOTHING_HELD);

        expect(task.pullRequestReopened(docs, null).openPullRequests).toEqual([
          docs,
        ]);
        expect(task.pullRequestReopened(url, null).openPullRequests).toEqual([
          url,
        ]);
      });

      it('tells of a pull request that reopens after a close it knows of, and keeps a held move until it hears of that close', () => {
        const heldMove = DeferredMove.moveTo(StationId.of('station_2'));
        const holding = Task.rehydrate({
          ...opened().pullRequestClosed(docs, NOW, NOTHING_HELD),
          pullRequestsHeldMove: heldMove,
        });
        const told = (task: Task) =>
          task
            .pullEvents()
            .filter((each) => each.kind === 'task.pull-request-reopened');

        const again = holding.pullRequestReopened(docs, null);

        expect(again.pullRequestsHeldMove).toBeNull();
        expect(told(again)).toEqual([
          expect.objectContaining({ taskId: again.id, url: docs }),
        ]);

        const ahead = holding.pullRequestReopened(url, NOW);

        expect(ahead.pullRequestsHeldMove).toEqual(heldMove);
        expect(told(ahead)).toEqual([]);
      });

      it('closes a pull request named in another letter case', () => {
        expect(
          opened().pullRequestClosed(
            PullRequestUrl.of('https://github.com/Acme/Docs/pull/3'),
            NOW,
            NOTHING_HELD,
          ).openPullRequests,
        ).toEqual([url]);
      });

      it('records each one it opens', () => {
        const task = added().assignRun(RUN, LINE);
        task.pullEvents();

        const kinds = task
          .recordPullRequest(RUN, url, NOW, LINE)
          .recordPullRequest(RUN, docs, NOW, LINE)
          .pullEvents()
          .map((each) => each.kind)
          .filter((kind) => kind === 'task.pull-request-opened');

        expect(kinds).toHaveLength(2);
      });
    });
  });

  describe('reviewing a pull request', () => {
    const url = PullRequestUrl.of('https://github.com/acme/widgets/pull/7');

    it('has the mark of the pull request, and reviews it rather than owning it', () => {
      const reviewing = added().reviews(
        url,
        { outside: false },
        LINE,
        new Date(0),
      );

      expect(reviewing.reviewedPullRequest?.url).toEqual(url);
      expect(reviewing.pullRequests).toEqual([]);
      expect(reviewing.reviewing).toBe(true);
      expect(reviewing.reviewedHead).toEqual({
        repository: Repository.of('acme/widgets'),
        ref: 'refs/pull/7/head',
      });
      expect(reviewing.marks.map(String)).toEqual([
        `github.review:${url.value}`,
      ]);
    });

    it('says which pull request it reviews, so Insights can tell people’s pull requests Spotlight touched', () => {
      const reviewing = added().reviews(
        url,
        { outside: false },
        LINE,
        new Date(0),
      );

      expect(reviewing.pullEvents()).toContainEqual(
        expect.objectContaining({
          kind: 'task.pull-request-review-taken',
          taskId: reviewing.id,
          url,
        }),
      );
    });

    it('reviews only a pull request whose head it can check out', () => {
      expect(() =>
        added().reviews(
          PullRequestUrl.of('https://gitlab.example/acme/7'),
          {
            outside: false,
          },
          LINE,
          new Date(0),
        ),
      ).toThrow(UnreviewablePullRequestError);
    });

    it('reviews nothing once it has a pull request of its own', () => {
      const own = added()
        .assignRun(RUN, LINE)
        .recordPullRequest(RUN, url, NOW, LINE);

      expect(own.reviewing).toBe(false);
      expect(own.reviewedHead).toBeNull();
      expect(() =>
        own.reviews(url, { outside: false }, LINE, new Date(0)),
      ).toThrow(InvalidTaskTransitionError);
    });

    it('neither opens nor edits a pull request while it reviews one', () => {
      const reviewing = added().reviews(url, { outside: false }, LINE, NOW);

      expect(() =>
        reviewing.pullRequestStep(Repository.of('acme/widgets')),
      ).toThrow(InvalidTaskTransitionError);
    });

    it('opens no pull request of its own while it reviews one', () => {
      const reviewing = added()
        .reviews(url, { outside: false }, LINE, new Date(0))
        .assignRun(RUN, LINE);

      expect(() =>
        reviewing.recordPullRequest(
          RUN,
          PullRequestUrl.of('https://github.com/acme/docs/pull/3'),
          NOW,
          LINE,
        ),
      ).toThrow(InvalidTaskTransitionError);
    });
  });

  describe('routed by a run', () => {
    const assigned = () => added().assignRun(RUN, LINE);
    const other = RunId.of('run_2');

    it('is passed on only by its current run', () => {
      expect(() =>
        assigned().passedOn(
          other,
          LINE,
          StationId.of('station_2'),
          TaskRank.of('m'),
          newNote,
        ),
      ).toThrow(InvalidTaskTransitionError);
      expect(
        assigned().passedOn(
          RUN,
          LINE,
          StationId.of('station_2'),
          TaskRank.of('m'),
          newNote,
        ).stationId,
      ).toEqual(StationId.of('station_2'));
    });

    it('records on its note that the run passed it on', () => {
      const { notes } = assigned().passedOn(
        RUN,
        LINE,
        StationId.of('station_2'),
        TaskRank.of('m'),
        newNote,
      );
      const move = itemAt(notes, notes.length - 1)?.move;

      expect(move?.to).toEqual(StationId.of('station_2'));
      expect(move?.madeOutsideARun).toBe(false);
    });

    it('is passed on only where the line leads from where it is', () => {
      expect(() =>
        assigned().passedOn(
          RUN,
          LINE,
          StationId.of('station_0'),
          TaskRank.of('m'),
          newNote,
        ),
      ).toThrow(InvalidTaskTransitionError);
    });

    it('is finished only by its current run', () => {
      expect(() => assigned().finishHere(other, LINE, newNote)).toThrow(
        InvalidTaskTransitionError,
      );
      expect(() => added().finishHere(RUN, LINE, newNote)).toThrow(
        InvalidTaskTransitionError,
      );
    });

    it('is finished only where its line ends', () => {
      const passed = assigned()
        .passedOn(
          RUN,
          LINE,
          StationId.of('station_2'),
          TaskRank.of('m'),
          newNote,
        )
        .assignRun(RUN, LINE);

      expect(() => passed.finishHere(RUN, LINE, newNote)).toThrow(
        InvalidTaskTransitionError,
      );
    });

    it('is put to a person by its current run, or by nobody while no run does', () => {
      expect(() => assigned().askedAbout(newNote, other)).toThrow(
        InvalidTaskTransitionError,
      );
      expect(() => assigned().askedAbout(newNote, null)).toThrow(
        InvalidTaskTransitionError,
      );
      expect(() => added().askedAbout(newNote, RUN)).toThrow(
        InvalidTaskTransitionError,
      );
      expect(assigned().askedAbout(newNote, RUN).running).toBe(false);
    });
  });

  describe('moving along its line', () => {
    const ELSEWHERE = lineMapOf({
      id: LineId.of('line_2'),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      key: LineKey.of('ops'),
      name: LineName.of('Ops'),
      stations: [
        station('station_9', 'Backlog', 0, { kind: 'backlog' }),
        station('completed_9', 'Completed', 1, { kind: 'completed' }),
      ],
    });

    it('will not be moved by a line it is not on', () => {
      expect(() =>
        added().react(
          ELSEWHERE,
          ELSEWHERE.backlog.id,
          TaskRank.of('m'),
          newNote,
        ),
      ).toThrow(UnknownStationError);
    });

    it('will not be moved to a station off its line', () => {
      expect(() =>
        added().react(LINE, ELSEWHERE.backlog.id, TaskRank.of('m'), newNote),
      ).toThrow(UnknownStationError);
    });

    it('will not be passed on to a station off its line', () => {
      expect(() =>
        added()
          .assignRun(RUN, LINE)
          .passedOn(RUN, LINE, ELSEWHERE.backlog.id, TaskRank.of('m'), newNote),
      ).toThrow(UnknownStationError);
    });

    const inBacklog = () =>
      Task.add({
        line: LINE,
        at: StationId.of('station_0'),
        title: TaskTitle.of('Fix the queue'),
        rank: TaskRank.of('i'),
        now: NOW,
        newId: () => 'task_1',
      });

    const mover = { mover: UserId.of('user_2') };

    it('is taken up by whoever moves it by hand out of the backlog into work', () => {
      expect(
        inBacklog().moveTo(
          LINE,
          StationId.of('station_1'),
          TaskRank.of('m'),
          newNote,
          mover,
        ).assignee,
      ).toEqual(UserId.of('user_2'));
    });

    it('is not taken up when parked back in the backlog by hand', () => {
      expect(
        added()
          .unassign()
          .moveTo(
            LINE,
            StationId.of('station_0'),
            TaskRank.of('m'),
            newNote,
            mover,
          ).assignee,
      ).toBeNull();
    });

    it('is not taken up when it leaves the backlog without a hand to move it', () => {
      expect(
        inBacklog().react(
          LINE,
          StationId.of('station_1'),
          TaskRank.of('m'),
          newNote,
        ).assignee,
      ).toBeNull();
    });
  });

  describe('moved by a person', () => {
    const hand = { mover: UserId.of('user_2') };
    const BACKLOG = StationId.of('station_0');
    const COMPLETED = StationId.of('completed_1');

    const at = (stationId: StationId) =>
      Task.add({
        line: LINE,
        at: stationId,
        title: TaskTitle.of('Fix the queue'),
        rank: TaskRank.of('i'),
        now: NOW,
        newId: () => 'task_1',
      });

    const moved = (from: StationId, to: StationId) =>
      at(from).moveTo(LINE, to, TaskRank.of('m'), newNote, hand);

    it('starts from the backlog at any work station', () => {
      expect(moved(BACKLOG, HERE).stationId).toEqual(HERE);
      expect(moved(BACKLOG, StationId.of('station_2')).stationId).toEqual(
        StationId.of('station_2'),
      );
    });

    it('records on its note who moved it, where to and why', () => {
      const { notes } = at(HERE).moveTo(
        LINE,
        BACKLOG,
        TaskRank.of('m'),
        newNote,
        { ...hand, reason: 'Wait for the API.' },
      );
      const move = itemAt(notes, notes.length - 1)?.move;

      expect(move?.to).toEqual(BACKLOG);
      expect(move?.by).toBe('person');
      expect(move?.who).toEqual(hand.mover);
      expect(move?.why).toBe('Wait for the API.');
      expect(move?.madeOutsideARun).toBe(true);
    });

    it('closes from anywhere into completed', () => {
      expect(moved(BACKLOG, COMPLETED).finished).toBe(true);
      expect(moved(HERE, COMPLETED).finished).toBe(true);
    });

    it('closes the question a station put to a person, when the person closes the task', () => {
      const closed = at(HERE)
        .askedAbout(
          {
            ...newNote,
            voice: Voice.station(RUN),
            suggestsClosing: true,
          },
          null,
        )
        .moveTo(LINE, COMPLETED, TaskRank.of('m'), newNote, hand);

      expect(closed.finished).toBe(true);
      expect(closed.awaitingReview).toBe(false);
      expect(closed.openConversation).toBeNull();
    });

    it('parks from a work station back in the backlog, detaching its run', () => {
      const parked = at(HERE)
        .assignRun(RUN, LINE)
        .moveTo(LINE, BACKLOG, TaskRank.of('m'), newNote, hand);

      expect(parked.stationId).toEqual(BACKLOG);
      expect(parked.running).toBe(false);
      expect(parked.pullEvents().map((each) => each.kind)).toContain(
        'task.run-detached',
      );
    });

    it('tells whether a person started, parked or closed it', () => {
      expect(actsOf(moved(BACKLOG, HERE))).toEqual([
        { action: 'started', by: 'user_2', after: null },
      ]);
      expect(actsOf(moved(HERE, BACKLOG))).toEqual([
        { action: 'parked', by: 'user_2', after: null },
      ]);
      expect(actsOf(moved(HERE, COMPLETED))).toEqual([
        { action: 'accepted', by: 'user_2', after: null },
      ]);
    });

    it('names the run that works on it when a person takes it away, also before that run wrote a note', () => {
      const working = at(HERE).assignRun(RUN, LINE);
      working.pullEvents();

      expect(
        actsOf(working.moveTo(LINE, BACKLOG, TaskRank.of('m'), newNote, hand)),
      ).toEqual([{ action: 'parked', by: 'user_2', after: 'run_1' }]);
    });

    it('names the run that last wrote a note on it when a person closes it', () => {
      const finished = at(HERE)
        .assignRun(RUN, LINE)
        .finishHere(RUN, LINE, { ...newNote, voice: Voice.station(RUN) });
      const reopened = finished.receiveMessage(
        RUN,
        { ...newNote, voice: Voice.person(UserId.of('user_1')) },
        HERE,
        senderOf(
          { ...newNote, voice: Voice.person(UserId.of('user_1')) },
          ACTING,
        ),
      );
      reopened.pullEvents();

      expect(
        actsOf(
          reopened.moveTo(LINE, COMPLETED, TaskRank.of('m'), newNote, hand),
        ),
      ).toEqual([{ action: 'accepted', by: 'user_2', after: 'run_1' }]);
    });

    it('tells nothing a person did when a reaction moves it', () => {
      expect(
        actsOf(
          at(HERE).react(
            LINE,
            StationId.of('station_2'),
            TaskRank.of('m'),
            newNote,
          ),
        ),
      ).toEqual([]);
    });

    it('will not be moved between work stations, which its runs pass it along', () => {
      expect(() => moved(HERE, StationId.of('station_2'))).toThrow(
        new MoveDeniedError('between-work-stations', 'Triage', 'Spec'),
      );
    });

    it('is moved on by a person to a station its station passes work to, while it waits on their answer', () => {
      const SPEC = StationId.of('station_2');
      const passed = at(HERE)
        .assignRun(RUN, LINE)
        .askedBy({ ...newNote, voice: Voice.station(RUN) }, RUN)
        .moveTo(LINE, SPEC, TaskRank.of('m'), newNote, hand);

      expect(passed.stationId).toEqual(SPEC);
      expect(passed.awaitingReview).toBe(false);
      expect(passed.running).toBe(false);
    });

    it('will not be moved on by a person to a station its station does not pass work to', () => {
      const atSpec = at(StationId.of('station_2'))
        .assignRun(RUN, LINE)
        .askedBy({ ...newNote, voice: Voice.station(RUN) }, RUN);

      expect(() =>
        atSpec.moveTo(LINE, HERE, TaskRank.of('m'), newNote, hand),
      ).toThrow(new MoveDeniedError('between-work-stations', 'Spec', 'Triage'));
    });

    it('is sent back between work stations once its line finished it, and tells a person sent it back', () => {
      const finished = at(HERE)
        .assignRun(RUN, LINE)
        .finishHere(RUN, LINE, { ...newNote, voice: Voice.station(RUN) });
      finished.pullEvents();

      const sentBack = finished.moveTo(
        LINE,
        StationId.of('station_2'),
        TaskRank.of('m'),
        newNote,
        hand,
      );

      expect(sentBack.stationId).toEqual(StationId.of('station_2'));
      expect(sentBack.finished).toBe(false);
      expect(actsOf(sentBack)).toEqual([
        { action: 'sent-back', by: 'user_2', after: 'run_1' },
      ]);
    });

    it('names the move note, with the reason, on the send-back it tells of (DOP-31)', () => {
      const finished = at(HERE)
        .assignRun(RUN, LINE)
        .finishHere(RUN, LINE, { ...newNote, voice: Voice.station(RUN) });
      finished.pullEvents();

      const sentBack = finished.moveTo(
        LINE,
        StationId.of('station_2'),
        TaskRank.of('m'),
        newNote,
        { ...hand, reason: 'Update the RUNBOOK' },
      );
      const move = sentBack.notes.find((note) => note.move);

      expect(move?.move?.why).toBe('Update the RUNBOOK');
      expect(saidOf(sentBack)).toEqual([move?.position.value]);
    });

    it('will not be moved out of completed', () => {
      const closed = moved(HERE, COMPLETED);

      expect(() =>
        closed.moveTo(LINE, BACKLOG, TaskRank.of('m'), newNote, hand),
      ).toThrow(MoveDeniedError);
      expect(() =>
        closed.moveTo(LINE, HERE, TaskRank.of('m'), newNote, hand),
      ).toThrow(MoveDeniedError);
    });

    it('is moved between work stations by a reaction, without a hand', () => {
      expect(
        at(HERE).react(
          LINE,
          StationId.of('station_2'),
          TaskRank.of('m'),
          newNote,
        ).stationId,
      ).toEqual(StationId.of('station_2'));
    });
  });

  describe('wanting a run', () => {
    it('wants one while idle at a station something runs at', () => {
      expect(added().wantsRun(LINE)).toBe(true);
    });

    it('wants none while it has a current run, a person is asked, or it is finished', () => {
      expect(added().assignRun(RUN, LINE).wantsRun(LINE)).toBe(false);
      expect(added().askedAbout(newNote, null).wantsRun(LINE)).toBe(false);
      expect(
        added()
          .react(LINE, StationId.of('completed_1'), TaskRank.of('m'), newNote)
          .wantsRun(LINE),
      ).toBe(false);
    });

    it('wants none where nothing runs', () => {
      expect(
        added()
          .react(LINE, StationId.of('station_0'), TaskRank.of('m'), newNote)
          .wantsRun(LINE),
      ).toBe(false);
    });
  });

  describe('its trail', () => {
    it('rejects a gap in it', () => {
      expect(() =>
        Task.rehydrate({
          ...added(),
          notes: [
            TaskNote.of({
              ...newNote,
              station: null,
              stationId: HERE,
              kind: 'message',
              position: NotePosition.of(1),
            }),
          ],
        }),
      ).toThrow(InconsistentStateError);
    });

    it('refuses a negative version', () => {
      expect(() => Task.rehydrate({ ...added(), version: -1 })).toThrow(
        InconsistentStateError,
      );
    });
  });

  describe('telling where it moved', () => {
    const movedEvents = (task: Task) =>
      task.pullEvents().filter((each) => each instanceof TaskMoved);

    it('says it moved from one station’s key to another’s, and when', () => {
      const task = added();
      task.pullEvents();

      const [moved] = movedEvents(
        task.react(LINE, StationId.of('station_2'), TaskRank.of('m'), newNote),
      );

      expect(moved).toEqual(
        new TaskMoved(
          task.id,
          task.workspaceId,
          { id: StationId.of('station_1'), key: StationKey.of('station-1') },
          { id: StationId.of('station_2'), key: StationKey.of('station-2') },
          NOW,
        ),
      );
    });

    it('says it moved when a run passes it on', () => {
      const assigned = added().assignRun(RUN, LINE);
      assigned.pullEvents();

      const moved = firstOf(
        movedEvents(
          assigned.passedOn(
            RUN,
            LINE,
            StationId.of('station_2'),
            TaskRank.of('m'),
            newNote,
          ),
        ),
      );

      expect(moved?.to.key).toEqual(StationKey.of('station-2'));
    });

    it('says nothing moved when it is only reordered', () => {
      const task = added();
      task.pullEvents();

      expect(movedEvents(task.reorderTo(TaskRank.of('z')))).toEqual([]);
    });

    it('says which run passed it on, from where to where and when', () => {
      const assigned = added().assignRun(RUN, LINE);
      assigned.pullEvents();

      const passed = assigned
        .passedOn(
          RUN,
          LINE,
          StationId.of('station_2'),
          TaskRank.of('m'),
          newNote,
        )
        .pullEvents()
        .filter((each) => each instanceof TaskPassed);

      expect(passed).toEqual([
        new TaskPassed(
          assigned.id,
          assigned.workspaceId,
          RUN,
          HERE,
          StationId.of('station_2'),
          NOW,
        ),
      ]);
    });

    it('says nothing was passed on when a happening moves it', () => {
      const task = added();
      task.pullEvents();

      expect(
        task
          .react(LINE, StationId.of('station_2'), TaskRank.of('m'), newNote)
          .pullEvents()
          .filter((each) => each instanceof TaskPassed),
      ).toEqual([]);
    });
  });
});

describe('Task, a failure reported on it', () => {
  const RUN_EXITED = TaskFailure.fromRun('exited');
  const LOOPED = TaskFailure.fromHook('notify', 'loop');
  const withRun = () => added().assignRun(RUN, LINE);
  const failure = (body: string) => ({
    ...newNote,
    body: TaskNoteBody.of(body),
  });

  it('puts the first failure to a person, saying where it came from', () => {
    const failed = withRun().failed(
      RUN_EXITED,
      failure('It exited 1.'),
      RUN,
      LINE,
    );

    expect(failed.awaitingReview).toBe(true);
    expect(failed.running).toBe(false);
    expect(failed.notes[0]?.kind).toBe('asked');
    expect(failed.notes[0]?.form).toBe('failure');
    expect(failed.notes[0]?.failure?.equals(RUN_EXITED)).toBe(true);
  });

  it('counts the same failure again while a person has not yet answered, rather than asking twice', () => {
    const failed = added()
      .failed(LOOPED, failure('Stopped a loop.'), null, LINE)
      .failed(LOOPED, failure('Stopped it again.'), null, LINE);

    expect(failed.notes).toHaveLength(1);
    expect(failed.notes[0]?.failure?.occurrences).toBe(2);
    expect(failed.notes[0]?.unread).toBe(true);
  });

  it('keeps a repeat in the conversation it belongs to once a person has answered', () => {
    const asked = withRun().failed(
      RUN_EXITED,
      failure('It exited 1.'),
      RUN,
      LINE,
    );
    const answered = asked.answerAs(OWNER, NotePosition.of(0), {
      ...newNote,
      body: TaskNoteBody.of('Try again.'),
      voice: Voice.person(UserId.of('user_1')),
    });
    const again = answered
      .assignRun(RunId.of('run_2'), LINE)
      .failed(
        RUN_EXITED,
        failure('It exited 1 again.'),
        RunId.of('run_2'),
        LINE,
      );

    expect(again.openConversation?.from).toEqual(NotePosition.of(0));
    expect(again.notes.map((each) => each.kind)).toEqual([
      'asked',
      'answered',
      'asked',
    ]);
    expect(again.notes[2]?.failure?.occurrences).toBe(2);
  });

  it('says a different failure in the open conversation rather than opening another', () => {
    const failed = added()
      .failed(LOOPED, failure('Stopped a loop.'), null, LINE)
      .failed(
        TaskFailure.fromHook('audit', 'loop'),
        failure('Stopped another.'),
        null,
        LINE,
      );

    expect(failed.notes.map((each) => each.kind)).toEqual(['asked', 'message']);
    expect(failed.openConversation?.from).toEqual(NotePosition.of(0));
  });

  describe('that comes again after something else', () => {
    const minute = (minutes: number) => new Date(+NOW + minutes * 60_000);
    const run = RunId.of('run_2');
    const failedOnce = (raised: TaskFailure, by: RunId | null) =>
      (by ? withRun() : added()).failed(
        raised,
        failure('It failed.'),
        by,
        LINE,
      );
    const askedAgain = (raised: TaskFailure, by: RunId | null) =>
      failedOnce(raised, by)
        .answerAs(OWNER, NotePosition.of(0), {
          ...newNote,
          body: TaskNoteBody.of('Try again.'),
          voice: Voice.person(UserId.of('user_1')),
        })
        .assignRun(run, LINE)
        .putToAPerson(run, {
          ...newNote,
          at: minute(1),
          body: TaskNoteBody.of('Which queue?'),
        });
    const told = (task: Task) =>
      task.notes.map(({ kind, failure: of, unread }) => [
        kind,
        of?.occurrences ?? 0,
        unread,
      ]);

    it.each([
      ['the run', RUN_EXITED, RUN, run],
      ['a hook', LOOPED, null, null],
    ])(
      'is said after a later question, which is unread again: %s',
      (_what, raised, first, second) => {
        const failed = askedAgain(raised, first)
          .read(NotePosition.of(0), minute(2), UserId.of('user_1'))
          .failed(
            raised,
            { ...failure('It failed again.'), at: minute(3) },
            second,
            LINE,
          );

        expect(told(failed)).toEqual([
          ['asked', 1, false],
          ['answered', 0, false],
          ['asked', 0, true],
          ['message', 2, false],
        ]);
        expect(failed.notes[3]?.at).toEqual(minute(3));
        expect(failed.notes[2]?.readBy).toBeNull();
      },
    );

    it('is said after somebody opened the conversation again, and is unread again', () => {
      const by = UserId.of('user_1');
      const said = { ...newNote, voice: Voice.person(by) };
      const reopened = failedOnce(LOOPED, null)
        .read(NotePosition.of(0), minute(1), by)
        .resolveAs(OWNER, NotePosition.of(0), said)
        .reopenAs(OWNER, NotePosition.of(0), said);
      const failed = reopened.failed(
        LOOPED,
        failure('Stopped it again.'),
        null,
        LINE,
      );

      expect(told(failed)).toEqual([
        ['asked', 1, true],
        ['passed', 0, false],
        ['reopened', 0, false],
        ['message', 2, false],
      ]);
    });

    it('is counted on that note when it comes once more, and is unread again', () => {
      const failed = askedAgain(LOOPED, null)
        .failed(LOOPED, failure('Stopped it again.'), null, LINE)
        .read(NotePosition.of(0), minute(2), UserId.of('user_1'))
        .failed(LOOPED, failure('Stopped it once more.'), null, LINE);

      expect(told(failed)).toEqual([
        ['asked', 1, false],
        ['answered', 0, false],
        ['asked', 0, true],
        ['message', 3, false],
      ]);
    });
  });

  describe('below something that waits for an answer', () => {
    const minute = (minutes: number) => new Date(+NOW + minutes * 60_000);
    const AUDITED = TaskFailure.fromHook('audit', 'loop');
    const reader = UserId.of('user_1');
    const asking = () =>
      withRun().putToAPerson(RUN, {
        ...newNote,
        body: TaskNoteBody.of('Which queue?'),
        voice: Voice.station(RUN),
      });
    const opened = (task: Task, at: number) =>
      task.read(NotePosition.of(0), minute(at), reader);
    const failing = (
      task: Task,
      raised: TaskFailure,
      at: number,
      by: RunId | null = null,
    ) =>
      task.failed(
        raised,
        { ...failure('It failed.'), at: minute(at) },
        by,
        LINE,
      );
    const told = (task: Task) =>
      task.notes.map(({ kind, failure: of }) =>
        of ? `${kind} ${of.source} ×${of.occurrences}` : kind,
      );
    const question = (task: Task) => ({
      isUnread: task.notes[0]?.unread,
      readBy: task.notes[0]?.readBy ?? null,
    });
    const UNREAD = { isUnread: true, readBy: null };
    const READ = { isUnread: false, readBy: reader };

    it.each([
      ['its run', RUN_EXITED, RUN],
      ['a hook', LOOPED, null],
    ])('makes the question unread again: %s', (_what, raised, by) => {
      const failed = failing(opened(asking(), 1), raised, 2, by);

      expect(question(failed)).toEqual(UNREAD);
      expect(told(failed)).toEqual(['asked', `message ${raised.source} ×1`]);
    });

    it('makes the question unread again for each different failure', () => {
      const once = opened(failing(asking(), LOOPED, 1), 2);
      const failed = failing(once, AUDITED, 3);

      expect(question(once)).toEqual(READ);
      expect(question(failed)).toEqual(UNREAD);
      expect(told(failed)).toEqual([
        'asked',
        'message hook:notify ×1',
        'message hook:audit ×1',
      ]);
    });

    it('makes a failure that waits unread again for a different one', () => {
      const failed = failing(
        opened(failing(added(), LOOPED, 1), 2),
        AUDITED,
        3,
      );

      expect(question(failed)).toEqual(UNREAD);
      expect(told(failed)).toEqual([
        'asked hook:notify ×1',
        'message hook:audit ×1',
      ]);
    });

    it('says failures that come in turn, each as the first in a row, and leaves the question read', () => {
      const both = failing(failing(asking(), LOOPED, 1), AUDITED, 2);
      const again = failing(opened(both, 3), LOOPED, 4);
      const inTurn = failing(failing(again, AUDITED, 5), LOOPED, 6);

      expect(question(again)).toEqual(READ);
      expect(question(inTurn)).toEqual(READ);
      expect(told(inTurn)).toEqual([
        'asked',
        'message hook:notify ×1',
        'message hook:audit ×1',
        'message hook:notify ×1',
        'message hook:audit ×1',
        'message hook:notify ×1',
      ]);
    });

    it('takes a failure of before the next question for a new one', () => {
      const both = failing(failing(asking(), LOOPED, 1), AUDITED, 2);
      const answered = both.answerAs(OWNER, NotePosition.of(0), {
        ...newNote,
        body: TaskNoteBody.of('The main one.'),
        voice: Voice.person(reader),
      });
      const next = RunId.of('run_2');
      const askedAgain = answered.assignRun(next, LINE).putToAPerson(next, {
        ...newNote,
        body: TaskNoteBody.of('And which account?'),
        voice: Voice.station(next),
      });
      const failed = failing(opened(askedAgain, 3), LOOPED, 4);

      expect(failed.notes.map(({ kind, unread }) => [kind, unread])).toEqual([
        ['asked', false],
        ['message', false],
        ['message', false],
        ['answered', false],
        ['asked', true],
        ['message', false],
      ]);
    });
  });

  it('detaches the run working it when the failure is not that run’s', () => {
    const failed = withRun().failed(
      LOOPED,
      failure('Stopped a loop.'),
      null,
      LINE,
    );

    expect(failed.running).toBe(false);
    expect(failed.pullEvents().map((each) => each.kind)).toContain(
      'task.run-detached',
    );
  });

  it('puts no failure on a finished task to anyone', () => {
    const finished = withRun().finishHere(RUN, LINE, newNote);

    expect(finished.movedOnFrom(HERE)).toBe(true);
    expect(() =>
      finished.failed(LOOPED, failure('Stopped a loop.'), null, LINE),
    ).toThrow(InvalidTaskTransitionError);
  });

  it('says each failure raised, where it was raised and how often it has repeated', () => {
    const failed = added()
      .failed(LOOPED, failure('Stopped a loop.'), null, LINE)
      .failed(LOOPED, failure('Stopped it again.'), null, LINE)
      .failed(RUN_EXITED, failure('It exited 1.'), null, LINE);

    expect(
      failed
        .pullEvents()
        .filter((each) => each instanceof TaskFailed)
        .map((each) => [
          each.stationId.value,
          each.failure.source,
          each.failure.code,
          each.failure.occurrences,
        ]),
    ).toEqual([
      [HERE.value, 'hook:notify', 'loop', 1],
      [HERE.value, 'hook:notify', 'loop', 2],
      [HERE.value, 'run', 'exited', 1],
    ]);
  });

  it('says which team’s line the failed task is on', () => {
    const raised = firstOf(
      withRun()
        .failed(RUN_EXITED, failure('It exited 1.'), RUN, LINE)
        .pullEvents()
        .filter((each) => each instanceof TaskFailed),
    );

    expect(raised?.teamId).toEqual(LINE.teamId);
  });

  it('leaves the task it failed from untouched, recording the failure only on the task it returns', () => {
    const task = withRun();
    task.pullEvents();

    const failed = task.failed(RUN_EXITED, failure('It exited 1.'), RUN, LINE);

    expect(task.hasEvents).toBe(false);
    expect(
      failed.pullEvents().filter((each) => each instanceof TaskFailed),
    ).toHaveLength(1);
  });

  it('takes a failure of a run only from the run that works on it', () => {
    const asking = withRun().putToAPerson(RUN, {
      ...newNote,
      voice: Voice.station(RUN),
    });

    expect(() =>
      asking.failed(
        RUN_EXITED,
        failure('It exited 1.'),
        RunId.of('run_old'),
        LINE,
      ),
    ).toThrow(InvalidTaskTransitionError);
  });

  it('makes a deferred move for a failure the line reports, given a place there, and not for one of its run', () => {
    const SPEC = StationId.of('station_2');
    const deferred = () =>
      withRun().deferMove(LINE, SPEC, { ...newNote, voice: Voice.world() });
    const failedBy = (by: RunId | null, rank: TaskRank | null) =>
      deferred().failed(RUN_EXITED, failure('It exited 1.'), by, LINE, rank);

    expect(failedBy(null, TaskRank.of('m')).stationId).toEqual(SPEC);
    for (const stays of [
      failedBy(RUN, TaskRank.of('m')),
      failedBy(null, null),
    ]) {
      expect(stays.stationId).toEqual(HERE);
      expect(stays.awaitingReview).toBe(true);
    }
  });

  it('says which run raised a failure, and when', () => {
    const raised = firstOf(
      withRun()
        .failed(RUN_EXITED, failure('It exited 1.'), RUN, LINE)
        .pullEvents()
        .filter((each) => each instanceof TaskFailed),
    );

    expect(raised?.by).toEqual(RUN);
    expect(raised?.at).toEqual(NOW);
  });

  it('says when it put the failure to a person, and that only a question of the run itself is the run asking', () => {
    const asked = firstOf(
      withRun()
        .failed(RUN_EXITED, failure('It exited 1.'), RUN, LINE)
        .pullEvents()
        .filter((each) => each instanceof TaskAsked),
    );
    const routed = firstOf(
      withRun()
        .askedAbout(failure('A person stopped the run.'), RUN)
        .pullEvents()
        .filter((each) => each instanceof TaskAsked),
    );
    const question = firstOf(
      withRun()
        .askedBy(failure('Which bucket?'), RUN)
        .pullEvents()
        .filter((each) => each instanceof TaskAsked),
    );

    expect(asked?.at).toEqual(NOW);
    expect(asked?.runAsked).toBe(false);
    expect(routed?.runAsked).toBe(false);
    expect(question?.runAsked).toBe(true);
    expect(question?.by).toEqual(RUN);
  });

  it('knows it has moved on from a station it is no longer at', () => {
    expect(added().movedOnFrom(HERE)).toBe(false);
    expect(added().movedOnFrom(StationId.of('station_2'))).toBe(true);
    expect(added().movedOnFrom(null)).toBe(false);
  });
});

describe('Task, its revision', () => {
  it('starts at the first revision and counts each move', () => {
    const moved = added().react(
      LINE,
      StationId.of('station_2'),
      TaskRank.of('i'),
      newNote,
    );

    expect(added().revision.value).toBe(0);
    expect(moved.revision.value).toBe(1);
    expect(moved.isAtRevision(TaskRevision.of(1))).toBe(true);
  });

  it('counts being finished as a move', () => {
    expect(
      added().assignRun(RUN, LINE).finishHere(RUN, LINE, newNote).revision
        .value,
    ).toBe(1);
  });

  it('does not count a message on it as a move', () => {
    expect(added().notedByStation(newNote).revision.value).toBe(0);
  });

  it('rejects what was decided on a revision it has moved on from', () => {
    expect(added().assertRevision(TaskRevision.of(0)).revision.value).toBe(0);
    expect(() => added().assertRevision(TaskRevision.of(1))).toThrow(
      StaleTaskRevisionError,
    );
    expect(() => TaskRevision.of(-1)).toThrow(InvalidTaskRevisionError);
  });

  it('says the task did not move when the revision named is not its own', () => {
    expect(() => added().assertRevision(TaskRevision.of(11))).toThrow(
      'The request used revision 11, but the current revision is 0. This revision doesn’t exist yet.',
    );
    expect(
      () =>
        added()
          .assignRun(RUN, LINE)
          .finishHere(RUN, LINE, newNote)
          .assertRevision(TaskRevision.of(0)).revision,
    ).toThrow('The task has moved since then.');
  });
});

describe('Task and the happenings received while it has a current run', () => {
  const world = { ...newNote, voice: Voice.world() };
  const SPEC = StationId.of('station_2');
  const COMPLETED = StationId.of('completed_1');

  const assigned = () => {
    const task = added().assignRun(RUN, LINE);
    task.pullEvents();
    return task;
  };

  const detached = (task: Task) =>
    task
      .pullEvents()
      .filter((each) => each.kind === 'task.run-detached')
      .map((each) => instanceOf(TaskRunDetached, each).runId);

  it('cannot be moved by a happening while it has a current run', () => {
    expect(() => assigned().react(LINE, SPEC, TaskRank.of('m'), world)).toThrow(
      InvalidTaskTransitionError,
    );
  });

  it('is moved by a happening while it has no current run, detaching nothing', () => {
    const moved = added().react(LINE, SPEC, TaskRank.of('m'), world);

    expect(moved.stationId).toEqual(SPEC);
    expect(detached(moved)).toEqual([]);
  });

  it('defers a move only while it has a current run, and never to where it is', () => {
    expect(() => added().deferMove(LINE, SPEC, world)).toThrow(
      InvalidTaskTransitionError,
    );
    expect(() => assigned().deferMove(LINE, HERE, world)).toThrow(
      InvalidTaskTransitionError,
    );
  });

  it('keeps the run and the station while a move is deferred', () => {
    const noted = assigned().deferMove(LINE, SPEC, world);

    expect(noted.stationId).toEqual(HERE);
    expect(noted.currentRunId).toEqual(RUN);
    expect(noted.deferredMoveTo).toEqual(SPEC);
    expect(noted.pullEvents().map((event) => event.kind)).toEqual([
      'task.noted',
    ]);
  });

  it('defers only the latest move', () => {
    expect(
      assigned()
        .deferMove(LINE, StationId.of('station_0'), world)
        .deferMove(LINE, SPEC, world).deferredMoveTo,
    ).toEqual(SPEC);
  });

  it('defers nothing once the run has passed it on, put it to a person, or a person moved it', () => {
    const noted = assigned().deferMove(LINE, SPEC, world);

    expect(
      noted.moveTo(LINE, StationId.of('station_0'), TaskRank.of('m'), newNote, {
        mover: UserId.of('user_1'),
      }).deferredMoveTo,
    ).toBeNull();

    expect(noted.askedAbout(newNote, RUN).deferredMoveTo).toBeNull();
    expect(
      noted.passedOn(RUN, LINE, SPEC, TaskRank.of('m'), newNote).deferredMoveTo,
    ).toBeNull();
    expect(happenedOn(noted, world).deferredMoveTo).toEqual(SPEC);
  });

  it('keeps a deferred move across a tool approval asked and granted while the run works', () => {
    const asked = assigned()
      .deferMove(LINE, SPEC, world)
      .clearFor(
        ApprovalSubject.toolCall(
          ToolCall.of(Tool.of('linear.comment'), ToolInputs.of({ body: 'x' })),
        ),
        ApprovalNeeded.of('linear.comment', 'It posts publicly.'),
        { ...newNote, voice: Voice.station(RUN) },
        RUN,
        null,
      ).task;

    expect(asked.deferredMoveTo).toEqual(SPEC);

    const granted = asked.answerAs(
      OWNER,
      NotePosition.of(1),
      { ...newNote, voice: Voice.person(UserId.of('user_1')) },
      'approved',
    );

    expect(granted.deferredMoveTo).toEqual(SPEC);
    expect(
      granted.moveAsDeferred(
        RUN,
        LINE,
        SPEC,
        TaskRank.of('m'),
        ending(ResolvedHandover.done(TaskNoteBody.of('Done.'))),
      ).stationId,
    ).toEqual(SPEC);
  });

  it('stops the run waiting on a tool approval when the approval is resolved', () => {
    const asking = assigned().clearFor(
      ApprovalSubject.toolCall(
        ToolCall.of(Tool.of('linear.comment'), ToolInputs.of({ body: 'x' })),
      ),
      ApprovalNeeded.of('linear.comment', 'It posts publicly.'),
      { ...newNote, voice: Voice.station(RUN) },
      RUN,
      null,
    ).task;

    asking.pullEvents();

    const resolved = asking.resolveAs(OWNER, NotePosition.of(0), ownersNote);

    expect(resolved.currentRunId).toBeNull();
    expect(detached(resolved)).toEqual([RUN]);
    expect(resolved.openConversation).toBeNull();
    expect(resolved.notes[resolved.notes.length - 1]).toMatchObject({
      kind: 'passed',
      form: 'resolved',
    });
  });

  it('is finished by a happening while its run works, detaching the run', () => {
    const finished = assigned().react(LINE, COMPLETED, TaskRank.of('m'), world);

    expect(finished.stationId).toEqual(COMPLETED);
    expect(finished.finished).toBe(true);
    expect(finished.currentRunId).toBeNull();
    expect(finished.awaitingReview).toBe(false);
    expect(detached(finished)).toEqual([RUN]);
  });

  it('cannot be moved by a happening to a station other than the completed one while its run works', () => {
    expect(() => assigned().react(LINE, SPEC, TaskRank.of('m'), world)).toThrow(
      InvalidTaskTransitionError,
    );
  });

  it('does not defer a move to the end of its line', () => {
    expect(() => assigned().deferMove(LINE, COMPLETED, world)).toThrow(
      InvalidTaskTransitionError,
    );
  });

  const ending = (handover: ResolvedHandover) => ({
    newNote: { ...newNote, voice: Voice.station(RUN) },
    handover,
  });

  it('is moved where a move was deferred to by the run that deferred it, saying why and in the run’s own words', () => {
    const moved = assigned()
      .deferMove(LINE, SPEC, world)
      .moveAsDeferred(
        RUN,
        LINE,
        SPEC,
        TaskRank.of('m'),
        ending(
          ResolvedHandover.review(
            TaskNoteBody.of('The run asked for someone to look at this.'),
            TaskNoteBody.of('Uploads retry now.'),
          ),
        ),
      );

    const passed = itemAt(moved.notes, 1);

    expect(moved.stationId).toEqual(SPEC);
    expect(moved.currentRunId).toBeNull();
    expect(passed?.kind).toBe('passed');
    expect(passed?.form).toBe('words');
    expect(passed?.body.value).toBe(
      'Moved to Spec when the run ended. An event arrived while the run was in progress.\n\nUploads retry now.',
    );
  });

  it('keeps what Spotlight found under a pass’s note as its own fact when it makes the deferred move, and drops it with an account that leaves it out (R11-P3-59)', () => {
    const NOTICE =
      '**This note says the work is complete, but the task has no pull request.**';
    const withNotice = (handover: ResolvedHandover) => {
      const noticed = ResolvedHandover.withNotice(handover, NOTICE);

      return {
        newNote: {
          ...newNote,
          body: noticed.body,
          notice: noticed.notice ?? null,
          voice: Voice.station(RUN),
        },
        handover: noticed,
      };
    };
    const movedWith = (handover: ResolvedHandover) =>
      itemAt(
        assigned()
          .deferMove(LINE, SPEC, world)
          .moveAsDeferred(
            RUN,
            LINE,
            SPEC,
            TaskRank.of('m'),
            withNotice(handover),
          ).notes,
        1,
      );

    const passed = movedWith(
      ResolvedHandover.pass(SPEC, TaskNoteBody.of('Uploads retry now.')),
    );
    const asked = movedWith(
      ResolvedHandover.review(
        TaskNoteBody.of('The run asked for someone to look at this.'),
        TaskNoteBody.of('Uploads retry now.'),
      ),
    );

    expect(passed?.notice).toBe(NOTICE);
    expect(passed?.ownWords).toBe(
      'Moved to Spec when the run ended. An event arrived while the run was in progress.\n\nUploads retry now.',
    );
    expect(asked?.notice).toBeNull();
    expect(asked?.ownWords).toBe(
      'Moved to Spec when the run ended. An event arrived while the run was in progress.\n\nUploads retry now.',
    );
  });

  it('names the happening that deferred a move on the line’s move when the run ends (R11-P3-49)', () => {
    const conflicted = Happening.of('github.pull_request.conflicted');
    const deferred = assigned().deferMove(LINE, SPEC, world, {
      why: 'The pull request conflicts with its base branch.',
      happening: conflicted,
    });
    const moved = deferred.moveAsDeferred(
      RUN,
      LINE,
      SPEC,
      TaskRank.of('m'),
      ending(ResolvedHandover.review(TaskNoteBody.of('Look.'))),
    );
    const failed = deferred.failed(
      TaskFailure.fromRun('exited'),
      world,
      null,
      LINE,
      TaskRank.of('m'),
    );

    for (const task of [moved, failed]) {
      const move = itemAt(task.notes, 1)?.move;

      expect(task.stationId).toEqual(SPEC);
      expect(move?.by).toBe('line');
      expect(move?.why).toBe(
        'The pull request conflicts with its base branch.',
      );
      expect(move?.happening).toEqual(conflicted);
    }
    expect(
      itemAt(
        assigned()
          .deferMove(LINE, SPEC, world)
          .moveAsDeferred(
            RUN,
            LINE,
            SPEC,
            TaskRank.of('m'),
            ending(ResolvedHandover.review(TaskNoteBody.of('Look.'))),
          ).notes,
        1,
      )?.move?.happening,
    ).toBeNull();
  });

  it('keeps the failure of a run that failed when a deferred move takes the task on', () => {
    const failure = TaskFailure.fromRun('exited');
    const moved = assigned()
      .deferMove(LINE, SPEC, world)
      .moveAsDeferred(
        RUN,
        LINE,
        SPEC,
        TaskRank.of('m'),
        ending(
          ResolvedHandover.failed(
            TaskNoteBody.of('The run failed: exit 1'),
            failure,
          ),
        ),
      );

    const passed = itemAt(moved.notes, 1);

    expect(passed?.form).toBe('failure');
    expect(passed?.failure).toEqual(failure);
    expect(passed?.body.value).toContain('The run failed: exit 1');
  });

  it('says which run passed it on when a deferred move takes it on', () => {
    const passed = assigned()
      .deferMove(LINE, SPEC, world)
      .moveAsDeferred(
        RUN,
        LINE,
        SPEC,
        TaskRank.of('m'),
        ending(ResolvedHandover.done(TaskNoteBody.of('Done.'))),
      )
      .pullEvents()
      .filter((each) => each instanceof TaskPassed);

    expect(passed).toEqual([
      new TaskPassed(added().id, added().workspaceId, RUN, HERE, SPEC, NOW),
    ]);
  });

  it('counts a failure that repeats one a person already answered when a deferred move takes the task on', () => {
    const exited = TaskFailure.fromRun('exited');
    const again = RunId.of('run_2');
    const answered = assigned()
      .failed(
        exited,
        { ...newNote, body: TaskNoteBody.of('Exit 1.') },
        RUN,
        LINE,
      )
      .answerAs(OWNER, NotePosition.of(0), {
        ...newNote,
        body: TaskNoteBody.of('Try again.'),
        voice: Voice.person(UserId.of('user_1')),
      })
      .assignRun(again, LINE);
    answered.pullEvents();

    const moved = answered
      .deferMove(LINE, SPEC, world)
      .moveAsDeferred(
        again,
        LINE,
        SPEC,
        TaskRank.of('m'),
        ending(
          ResolvedHandover.failed(TaskNoteBody.of('Exit 1 again.'), exited),
        ),
      );

    expect(
      moved
        .pullEvents()
        .filter((each) => each instanceof TaskFailed)
        .map((each) => each.failure.occurrences),
    ).toEqual([2]);
    expect(moved.notes[moved.notes.length - 1]?.failure?.occurrences).toBe(2);
  });

  it('is moved for a deferred move only by its current run, and only to where the move was deferred to', () => {
    const noted = assigned().deferMove(LINE, SPEC, world);
    const review = ending(ResolvedHandover.review(TaskNoteBody.of('Look.')));

    expect(() =>
      noted.moveAsDeferred(
        RunId.of('run_9'),
        LINE,
        SPEC,
        TaskRank.of('m'),
        review,
      ),
    ).toThrow(InvalidTaskTransitionError);
    expect(() =>
      noted.moveAsDeferred(RUN, LINE, COMPLETED, TaskRank.of('m'), review),
    ).toThrow(InvalidTaskTransitionError);
    expect(() =>
      assigned().moveAsDeferred(RUN, LINE, SPEC, TaskRank.of('m'), review),
    ).toThrow(InvalidTaskTransitionError);
  });

  describe('while its run waits on a person', () => {
    const paused = () => {
      const task = assigned().putToAPerson(RUN, {
        ...newNote,
        voice: Voice.station(RUN),
      });
      task.pullEvents();
      return task;
    };

    it('keeps a note its run has not read for when the run goes on, and says that the run asks', () => {
      const task = happenedOn(assigned(), {
        ...newNote,
        voice: Voice.world(),
      });
      const unread = task.pendingFor(RUN).length;
      const asked = task.putToAPerson(RUN, {
        ...newNote,
        voice: Voice.station(RUN),
      });

      expect(unread).toBeGreaterThan(0);
      expect(asked.pendingFor(RUN).length).toBeGreaterThanOrEqual(unread);
      expect(
        asked.pullEvents().filter((each) => each instanceof TaskAsked),
      ).toEqual([expect.objectContaining({ by: RUN, runAsked: true })]);
    });

    it('defers a move, keeping the run and the question', () => {
      const noted = paused().deferMove(LINE, SPEC, world);

      expect(noted.stationId).toEqual(HERE);
      expect(noted.currentRunId).toEqual(RUN);
      expect(noted.awaitingReview).toBe(true);
      expect(noted.openConversation).toEqual({
        from: NotePosition.of(0),
        to: null,
      });
      expect(noted.deferredMoveTo).toEqual(SPEC);
      expect(noted.pullEvents().map((event) => event.kind)).toEqual([
        'task.noted',
      ]);
    });

    it('is moved by a happening, closing the question and detaching its run', () => {
      const moved = paused().react(LINE, SPEC, TaskRank.of('m'), world);

      expect(moved.stationId).toEqual(SPEC);
      expect(moved.currentRunId).toBeNull();
      expect(moved.awaitingReview).toBe(false);
      expect(moved.openConversation).toBeNull();
      expect(detached(moved)).toEqual([RUN]);
    });

    it('cannot be moved by a happening while it waits on a tool approval', () => {
      const approving = assigned().clearFor(
        ApprovalSubject.toolCall(
          ToolCall.of(Tool.of('linear.comment'), ToolInputs.of({ body: 'x' })),
        ),
        ApprovalNeeded.of('linear.comment', 'It posts publicly.'),
        { ...newNote, voice: Voice.station(RUN) },
        RUN,
        null,
      ).task;

      expect(() =>
        approving.react(LINE, SPEC, TaskRank.of('m'), world),
      ).toThrow(InvalidTaskTransitionError);
    });

    it('cannot be moved by a happening while it waits on a tool approval asked after an answered question', () => {
      const answered = paused().answerAs(OWNER, NotePosition.of(0), {
        ...newNote,
        voice: Voice.person(UserId.of('user_1')),
      });
      const approving = answered.clearFor(
        ApprovalSubject.toolCall(
          ToolCall.of(Tool.of('linear.comment'), ToolInputs.of({ body: 'x' })),
        ),
        ApprovalNeeded.of('linear.comment', 'It posts publicly.'),
        { ...newNote, voice: Voice.station(RUN) },
        RUN,
        null,
      ).task;

      expect(approving.openConversation?.from).toEqual(NotePosition.of(0));
      expect(approving.decisionPending).toBe(true);
      expect(() =>
        approving.react(LINE, SPEC, TaskRank.of('m'), world),
      ).toThrow(InvalidTaskTransitionError);
    });

    it('takes no late answer once a happening has moved it, and stays where it moved', () => {
      const moved = paused().react(LINE, SPEC, TaskRank.of('m'), world);
      const late = { ...newNote, voice: Voice.person(UserId.of('user_1')) };

      expect(() => moved.answerAs(OWNER, NotePosition.of(0), late)).toThrow(
        InvalidTaskTransitionError,
      );
      expect(() =>
        moved.receiveMessage(RUN, late, HERE, senderOf(late, ACTING)),
      ).toThrow(InvalidTaskTransitionError);
      expect(moved.stationId).toEqual(SPEC);
      expect(moved.awaitingReview).toBe(false);
    });

    it('is finished by a happening while it waits on a tool approval', () => {
      const approving = assigned().clearFor(
        ApprovalSubject.toolCall(
          ToolCall.of(Tool.of('linear.comment'), ToolInputs.of({ body: 'x' })),
        ),
        ApprovalNeeded.of('linear.comment', 'It posts publicly.'),
        { ...newNote, voice: Voice.station(RUN) },
        RUN,
        null,
      ).task;

      const finished = approving.react(
        LINE,
        COMPLETED,
        TaskRank.of('m'),
        world,
      );

      expect(finished.finished).toBe(true);
      expect(finished.currentRunId).toBeNull();
      expect(finished.awaitingReview).toBe(false);
      expect(finished.decisionPending).toBe(false);

      const asked = approving.openConversation?.from;

      if (asked === undefined) {
        throw new Error('expected an open conversation');
      }

      expect(() =>
        finished.answerAs(OWNER, asked, {
          ...newNote,
          voice: Voice.person(UserId.of('user_1')),
        }),
      ).toThrow(InvalidTaskTransitionError);
    });

    it('is finished by a happening, closing the question and detaching its run', () => {
      const finished = paused().react(LINE, COMPLETED, TaskRank.of('m'), world);

      expect(finished.stationId).toEqual(COMPLETED);
      expect(finished.finished).toBe(true);
      expect(finished.currentRunId).toBeNull();
      expect(finished.awaitingReview).toBe(false);
      expect(finished.openConversation).toBeNull();
      expect(detached(finished)).toEqual([RUN]);
    });

    it('is moved where a move was deferred to once its run ends without passing it on', () => {
      const moved = paused()
        .deferMove(LINE, SPEC, world)
        .moveAsDeferred(
          RUN,
          LINE,
          SPEC,
          TaskRank.of('m'),
          ending(ResolvedHandover.review(TaskNoteBody.of('Stopped.'))),
        );

      expect(moved.stationId).toEqual(SPEC);
      expect(moved.currentRunId).toBeNull();
      expect(moved.awaitingReview).toBe(false);
    });
  });
});

describe('Task, the station of its notes', () => {
  const SPEC = StationId.of('station_2');

  it('writes a note at the station the task is at', () => {
    const [written] = added().notedByStation(newNote).notes;

    expect(written.stationId).toEqual(HERE);
  });

  it('writes a pass at the station the task leaves', () => {
    const passed = added()
      .assignRun(RUN, LINE)
      .passedOn(RUN, LINE, SPEC, TaskRank.of('j'), newNote);

    expect(passed.stationId).toEqual(SPEC);
    expect(passed.notes[passed.notes.length - 1].stationId).toEqual(HERE);
  });
});

describe('Task started over on the line’s current configuration', () => {
  const asking = () =>
    added()
      .assignRun(RUN, LINE)
      .recordSession(RUN, HarnessSession.of('session_1'), RunnerId.of('r_1'))
      .askedBy({ ...newNote, voice: Voice.station(RUN) }, RUN);
  const startNote = {
    ...newNote,
    line: LINE,
    body: TaskNoteBody.startedOver(StationName.of('Triage')),
  };

  it('lets go of the run it waits on and its session, so the next run starts fresh at the same station', () => {
    const waiting = asking();
    waiting.pullEvents();

    const started = waiting.startOver(LINE, startNote);

    expect(started.stationId).toEqual(HERE);
    expect(started.running).toBe(false);
    expect(started.session).toBeNull();
    expect(started.claimedBy).toBeNull();
    expect(started.awaitingReview).toBe(false);
    expect(started.wantsRun(LINE)).toBe(true);
    expect(waiting.openAsk).not.toBeNull();
    expect(started.openAsk).toBeNull();
    expect(started.decisionPending).toBe(false);
    expect(started.revision.value).toBe(waiting.revision.value + 1);
    expect(lastOf(started)?.body.value).toContain('not the conversation');
  });

  it('stops a run that is still working, so a fresh one takes its place', () => {
    const working = added().assignRun(RUN, LINE);
    working.pullEvents();
    const started = working.startOver(LINE, startNote);

    expect(started.running).toBe(false);
    expect(
      started
        .pullEvents()
        .filter((each) => each instanceof TaskRunDetached)
        .map((each) => each.runId),
    ).toEqual([RUN]);
  });

  it('records that it started over, so its old sandbox takes no next run', () => {
    const waiting = asking();
    waiting.pullEvents();

    expect(
      waiting
        .startOver(LINE, startNote)
        .pullEvents()
        .filter((each) => each instanceof TaskStartedOver)
        .map((each) => each.taskId),
    ).toEqual([waiting.id]);
  });

  it('no longer says that no run started', () => {
    const waiting = added()
      .assignRun(RUN, LINE)
      .recordSession(RUN, HarnessSession.of('session_1'), RunnerId.of('r_1'))
      .leaveRun(RUN, NOW)
      .notStartedOn(LINE);

    expect(waiting.runNotStarted).not.toBeNull();
    expect(waiting.startOver(LINE, startNote).runNotStarted).toBeNull();
  });

  it('has nothing to start over before any run worked it', () => {
    expect(added().startsOver).toBe(false);
    expect(() => added().startOver(LINE, startNote)).toThrow(
      InvalidTaskTransitionError,
    );
  });

  it('is not started over at a station where no agent runs', () => {
    const backlog = Task.rehydrate({
      ...asking(),
      stationId: StationId.of('station_0'),
    });

    expect(() => backlog.startOver(LINE, startNote)).toThrow(
      'where no agent runs',
    );
  });

  it('is not started over once finished', () => {
    const finished = added()
      .assignRun(RUN, LINE)
      .recordSession(RUN, HarnessSession.of('session_1'), RunnerId.of('r_1'))
      .finishHere(RUN, LINE, { ...newNote, voice: Voice.station(RUN) });

    expect(finished.startsOver).toBe(false);
    expect(() => finished.startOver(LINE, startNote)).toThrow(
      InvalidTaskTransitionError,
    );
  });
});

describe('the pull requests a task waits on', () => {
  const URL_7 = PullRequestUrl.of('https://github.com/acme/widgets/pull/7');
  const LATER = new Date(NOW.getTime() + 15 * 60_000);
  const opened = () =>
    added().assignRun(RUN, LINE).recordPullRequest(RUN, URL_7, NOW, LINE);

  it('names an open pull request, opened before the time, once no run works the task', () => {
    const waiting = opened().leaveRun(RUN, NOW);

    expect(waiting.pullRequestsAwaitedSince(LATER, LINE)).toEqual([URL_7]);
    expect(waiting.pullRequestsAwaitedSince(NOW, LINE)).toEqual([]);
  });

  it('names none while a run works the task', () => {
    expect(opened().pullRequestsAwaitedSince(LATER, LINE)).toEqual([]);
  });

  it('names an open pull request of a task finished at the end of its line, and none once the task is completed', () => {
    const finished = opened().finishHere(RUN, LINE, {
      ...newNote,
      voice: Voice.station(RUN),
    });

    expect(finished.finished).toBe(true);
    expect(finished.pullRequestsAwaitedSince(LATER, LINE)).toEqual([URL_7]);

    const completed = finished.moveTo(
      LINE,
      StationId.of('completed_1'),
      TaskRank.of('m'),
      newNote,
      { mover: UserId.of('user_2') },
    );

    expect(completed.pullRequestsAwaitedSince(LATER, LINE)).toEqual([]);
  });

  it('names none once the pull request is closed', () => {
    const closed = opened()
      .leaveRun(RUN, NOW)
      .pullRequestClosed(URL_7, NOW, { line: null, ranksAtHeldMove: [] }, true);

    expect(closed.pullRequestsAwaitedSince(LATER, LINE)).toEqual([]);
  });
});

describe('the branch pushes a task waits on a pull request for', () => {
  const WIDGETS = Repository.of('acme/widgets');
  const URL_7 = PullRequestUrl.of('https://github.com/acme/widgets/pull/7');
  const SINCE = new Date(NOW.getTime() - 60 * 60_000);
  const BEFORE = new Date(NOW.getTime() + 15 * 60_000);
  const ON_WIDGETS = lineMapOf({
    id: LINE.id,
    workspaceId: LINE.workspaceId,
    teamId: LINE.teamId,
    key: LINE.key,
    name: LINE.name,
    stations: LINE.stations,
    repositories: [repositoryOf(WIDGETS)],
  });
  const pushed = (task: Task, at = NOW) =>
    Task.rehydrate({
      ...task,
      pushedHeads: [
        PushedHead.of(WIDGETS, CommitSha.of('a'.repeat(40)), at, false),
      ],
    });

  it('names a repository the branch was pushed to in the window, with no pull request known and no run', () => {
    expect(
      pushed(added()).branchPushesAwaitingPullRequest(
        { since: SINCE, before: BEFORE },
        ON_WIDGETS,
      ),
    ).toEqual([WIDGETS]);
    expect(
      pushed(
        added(),
        new Date(SINCE.getTime() - 1),
      ).branchPushesAwaitingPullRequest(
        { since: SINCE, before: BEFORE },
        ON_WIDGETS,
      ),
    ).toEqual([]);
    expect(
      pushed(added()).branchPushesAwaitingPullRequest(
        { since: SINCE, before: BEFORE },
        LINE,
      ),
    ).toEqual([]);
  });

  it('names none while a run works the task, once it knows a pull request, or once it is completed', () => {
    const window = { since: SINCE, before: BEFORE };

    expect(
      pushed(added().assignRun(RUN, LINE)).branchPushesAwaitingPullRequest(
        window,
        ON_WIDGETS,
      ),
    ).toEqual([]);
    expect(
      pushed(added())
        .recordFoundBranchPullRequest(URL_7, NOW, ON_WIDGETS)
        .branchPushesAwaitingPullRequest(window, ON_WIDGETS),
    ).toEqual([]);
    expect(
      pushed(
        added().moveTo(
          LINE,
          StationId.of('completed_1'),
          TaskRank.of('m'),
          newNote,
          { mover: UserId.of('user_2') },
        ),
      ).branchPushesAwaitingPullRequest(window, ON_WIDGETS),
    ).toEqual([]);
  });

  it('takes a pull request found on its branch as open, once, even when GitHub has closed it since', () => {
    const took = pushed(added()).recordFoundBranchPullRequest(
      URL_7,
      NOW,
      ON_WIDGETS,
    );

    expect(took.openPullRequests).toEqual([URL_7]);
    expect(took.recordFoundBranchPullRequest(URL_7, NOW, ON_WIDGETS)).toBe(
      took,
    );
  });
});

describe('Task, reacting to what happened', () => {
  const on = {
    at: NOW,
    voice: Voice.world(),
    fromOutside: false,
    attachments: [],
    ranksAtDestination: [TaskRank.of('g'), TaskRank.of('t')],
    members: TeamMembers.of([]),
  };
  const note = { line: LINE, body: newNote.body, anchor: null };
  const asks = {
    ...note,
    kind: 'asks' as const,
    closed: {
      url: PullRequestUrl.of('https://github.com/acme/widgets/pull/7'),
      merged: false,
      at: NOW,
    },
  };

  it('asks a person only while no run works on it', () => {
    const working = added().assignRun(RUN, LINE);

    expect(added().reactTo(asks, on)?.awaitingReview).toBe(true);

    const told = present(working.reactTo(asks, on));

    expect(told.awaitingReview).toBe(false);
    expect(told.hasCurrentRun(RUN)).toBe(true);
    expect(lastOf(told)?.body).toEqual(note.body);
  });

  it('asks no second question while it waits on a person', () => {
    const waiting = added().askedAbout(newNote, null);
    waiting.pullEvents();

    const told = present(waiting.reactTo(asks, on));

    expect(told.awaitingReview).toBe(true);
    expect(told.notes).toHaveLength(2);
    expect(told.pullEvents().map((each) => each.kind)).toEqual(['task.noted']);
  });

  it('keeps where in the pull request the words beside an answer were said', () => {
    const anchor = Anchor.of({ body: 'Look again.' });
    const answered = added()
      .askedAbout(newNote, null)
      .reactTo(
        {
          ...note,
          kind: 'answers',
          to: NotePosition.of(0),
          aside: { line: LINE, body: TaskNoteBody.of('From outside.'), anchor },
        },
        on,
      );

    expect(answered?.awaitingReview).toBe(false);
    expect(answered?.notes[1]?.anchor).toEqual(anchor);
    expect(answered?.notes[2]?.anchor).toBeNull();
  });

  it('goes first at the station it moves to', () => {
    const moved = added().reactTo(
      {
        ...note,
        kind: 'moves',
        to: present(LINE.stationAt(StationId.of('station_2'))),
        closed: null,
        asks: null,
        why: null,
        happening: null,
      },
      on,
    );

    expect(moved?.stationId).toEqual(StationId.of('station_2'));
    expect(present(moved).rank.value < 'g').toBe(true);
  });
});

describe('Task, given a run', () => {
  const OTHER = RunId.of('run_2');
  const working = () => added().assignRun(RUN, LINE);

  it('takes no second run beside the one it has', () => {
    expect(() => working().assignRun(OTHER, LINE)).toThrow(
      'already has a run in progress',
    );
  });

  it('tells that none started, only at a station where an agent runs', () => {
    const task = added();
    task.pullEvents();
    const waiting = task.notStartedOn(LINE);
    const kinds = (of: Task) => of.pullEvents().map((each) => each.kind);

    expect(kinds(waiting)).toEqual(['task.run-not-started']);

    const elsewhere = StationId.of('station_0');
    const parked = Task.rehydrate({ ...task, stationId: elsewhere });
    const dropped = Task.rehydrate({
      ...waiting,
      stationId: elsewhere,
    }).notStartedOn(LINE);

    expect(parked.notStartedOn(LINE)).toBe(parked);
    expect(dropped.runNotStarted).toBeNull();
    expect(kinds(dropped)).toEqual(['task.run-start-dropped']);
  });

  it('wants no run, and says nothing of one that did not start, where its station is gone', () => {
    const gone = { stationId: StationId.of('station_gone') };
    const task = Task.rehydrate({ ...added(), ...gone });
    const waiting = Task.rehydrate({ ...added().notStartedOn(LINE), ...gone });

    expect(task.notStartedOn(LINE)).toBe(task);
    expect(task.wantsRun(LINE)).toBe(false);
    expect(waiting.withoutAgentOn(LINE).runNotStarted).toBeNull();
  });

  it('tells that its run left it', () => {
    const task = working();
    task.pullEvents();

    expect(task.leaveRun(RUN, NOW).pullEvents()).toContainEqual(
      expect.objectContaining({ kind: 'task.run-ended', runId: RUN }),
    );
  });

  it('no longer says that none started', () => {
    const waiting = added().notStartedOn(LINE);

    expect(waiting.runNotStarted).not.toBeNull();

    const started = waiting.assignRun(RUN, LINE);

    expect(started.runNotStarted).toBeNull();
    expect(() => Task.rehydrate({ ...started })).not.toThrow();
  });

  it('gives up its own run that never started, and keeps another', () => {
    const task = working();

    expect(task.dropUnstartedRun(RUN).running).toBe(false);
    expect(task.dropUnstartedRun(OTHER)).toBe(task);
  });
});

describe('Task, as it is stored', () => {
  const stored = (over: Partial<Parameters<typeof Task.rehydrate>[0]>) => () =>
    Task.rehydrate({ ...added(), ...over });
  const ONE = TaskId.of('task_7');
  const OTHER = TaskId.of('task_8');

  it('loads with completed blockers beside the ones it waits for', () => {
    expect(stored({})).not.toThrow();
    expect(
      stored({ blockedBy: [ONE], completedBlockers: [OTHER] }),
    ).not.toThrow();
    expect(stored({ completedBlockers: [ONE, OTHER] })).not.toThrow();
  });

  it('is nothing anybody can load when a blocker it names as completed is itself, named twice or still waited for', () => {
    const wrong =
      'names a completed blocker twice, or as one it still waits for';

    expect(stored({ completedBlockers: [added().id] })).toThrow(wrong);
    expect(stored({ completedBlockers: [ONE, ONE] })).toThrow(wrong);
    expect(stored({ blockedBy: [ONE], completedBlockers: [ONE] })).toThrow(
      wrong,
    );
  });

  it('is nothing anybody can load with a run beside its end, or beside a run that could not start', () => {
    expect(stored({ currentRunId: RUN })).not.toThrow();
    expect(stored({ currentRunId: RUN, finishedAt: NOW })).toThrow(
      'is finished yet still has a current run',
    );
    expect(
      stored({
        currentRunId: RUN,
        runNotStarted: added().notStartedOn(LINE).runNotStarted,
      }),
    ).toThrow('has a run yet notes that its run could not start');
  });

  it('is nothing anybody can load when it reviews a pull request without a branch to check out', () => {
    expect(
      stored({
        reviewedPullRequest: ReviewedPullRequest.of(
          PullRequestUrl.of('https://github.com/acme/widgets/pull/7'),
          { outside: false },
        ),
      }),
    ).not.toThrow();
    expect(
      stored({
        reviewedPullRequest: ReviewedPullRequest.of(
          PullRequestUrl.of('https://example.com/pulls/7'),
          { outside: false },
        ),
      }),
    ).toThrow('reviews a pull request whose head it cannot check out');
  });

  it('is nothing anybody can load with two open holds', () => {
    const held = added()
      .assignRun(RUN, LINE)
      .heldOnMessage(
        RUN,
        {
          id: HoldId.of('hold_1'),
          members: TeamMembers.of([OWNER.person]),
          line: LINE,
          currentRunStarted: true,
          at: NOW,
        },
        { ...ownersNote, line: LINE },
        HERE,
        OWNER,
      );

    expect(() => Task.rehydrate({ ...held })).not.toThrow();
    expect(() =>
      Task.rehydrate({ ...held, holds: [...held.holds, ...held.holds] }),
    ).toThrow('has two open holds');
    expect(() => Task.rehydrate({ ...held, assignee: null })).toThrow(
      'is on hold for one person and assigned to another',
    );
  });

  it('loads with what it was stored with', () => {
    const kept = {
      reviewedPullRequest: ReviewedPullRequest.of(
        PullRequestUrl.of('https://github.com/acme/widgets/pull/7'),
        { outside: true },
      ),
      heldMarks: [partial<HeldMark>({})],
      assignee: UserId.of('user_2'),
      attachments: [partial<Attachment>({})],
      proposedIn: partial<ProposalOrigin>({}),
      draftGeneration: DraftGeneration.of(3),
      answeredTurnAt: NOW,
      runNotStarted: added().notStartedOn(LINE).runNotStarted,
      agentCommands: [AgentCommand.of('maintenance check')],
    };

    const loaded = stored(kept)();

    expect(loaded).toMatchObject(kept);
    expect(loaded.proposedIn).toBe(kept.proposedIn);
    expect(stored({ draftGeneration: undefined })().draftGeneration).toEqual(
      DraftGeneration.first(),
    );
  });
});
