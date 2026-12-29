import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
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
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { SendMessageHandler } from '@work/application/commands/handlers/send-message.handler';
import { SendMessageCommand } from '@work/application/commands/send-message.command';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { LiveTaskDraftsPort } from '@work/application/ports/live-task-drafts.port';
import { processedEventsInMemory } from '@work/application/ports/processed-events.fake-spec';
import type { ProcessedEventsPort } from '@work/application/ports/processed-events.port';
import { AgentTags } from '@work/application/services/agent-tags.service';
import type { TaskDispatching } from '@work/application/services/dispatch-task.service';
import { DraftSending } from '@work/application/services/draft-sending.service';
import type { FilesLoader } from '@work/application/services/files-loader.service';
import { MessageSending } from '@work/application/services/message-sending.service';
import { workAccessSeeing } from '@work/application/services/work-access.fake-spec';
import type { Dispatch } from '@work/domain/aggregates/dispatch.aggregate';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskAnswered } from '@work/domain/events/task-answered.event';
import type { DispatchRepository } from '@work/domain/repositories/dispatch.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { DraftGeneration } from '@work/domain/value-objects/draft-generation.vo';
import { HoldId } from '@work/domain/value-objects/hold-id.vo';
import {
  lineMapOf,
  routesOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskRevision } from '@work/domain/value-objects/task-revision.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { everybodyActs } from '@work/domain/value-objects/team-actors.fake-spec';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const MEMBER = TeamStanding.of({
  seesTeam: true,
  actsOnTeam: true,
  memberOfTeam: true,
});

const NOW = new Date('2026-09-29T09:00:00.000Z');
const OWNER = UserId.of('user_1');
const RUN = RunId.of('run_1');
const REVIEW = StationId.of('station_review');

const station = (
  id: string,
  name: string,
  position: number,
  extra: Partial<Parameters<typeof stationOf>[0]> = {},
) =>
  stationOf({
    id: StationId.of(id),
    key: StationKey.of(name.toLowerCase().split(' ').join('-')),
    name: StationName.of(name),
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
    station('station_backlog', 'Backlog', 0, { kind: 'backlog' }),
    station('station_review', 'Code Review', 1, {
      harness: HarnessId.of('dev'),
      routes: routesOf({ stations: [], ends: true }),
    }),
    station('station_completed', 'Completed', 2, { kind: 'completed' }),
  ],
});

const stationNote = (body: string) => ({
  line: null,
  body: TaskNoteBody.of(body),
  at: NOW,
  voice: Voice.station(RUN),
});

const handed = () =>
  Task.add({
    line,
    at: REVIEW,
    title: TaskTitle.of('Fix the queue'),
    rank: TaskRank.of('i'),
    createdBy: OWNER,
    now: NOW,
    newId: () => 'task_1',
  }).assignRun(RUN, line);

const finished = () =>
  handed().finishHere(RUN, line, stationNote('Opened the pull request.'));

const paused = () =>
  handed().putToAPerson(RUN, stationNote('Which queue should I drain?'));

const OUTSIDER = 'outsider';
const BYSTANDER = 'bystander';

let saved: Task | undefined;
let typed: string[];
const dispatched: Task[] = [];
const announced: number[] = [];

const sendMessage = (
  task: Task,
  body = 'Rename the flag too.',
  sentBy = OWNER.value,
  runnerFor: string | null = 'run_2',
  shared: {
    coAuthors?: string[];
    draftGeneration?: number | null;
    messageId?: string;
    after?: number;
    processed?: ProcessedEventsPort;
  } = {},
) => {
  const access = workAccessSeeing(
    (_teamId, viewer) => viewer.value !== OUTSIDER,
    {
      onTeam: (_teamId, viewer) => viewer.value !== BYSTANDER,
      members: [OWNER, UserId.of('teammate')],
    },
  );
  const live: LiveTaskDraftsPort = {
    writers: async () => typed.map(UserId.of),
    sent: async (_taskId, next) => {
      announced.push(next.value);
    },
  };

  const dispatch: TaskDispatching = {
    runIdFor: async ({ task: wanting }) => {
      dispatched.push(wanting);
      return nonEmpty(runnerFor) ? RunId.of(runnerFor) : null;
    },
  };

  const files = partial<FilesLoader>({
    handedOver: async () => [],
    takenIn: async () => undefined,
  });
  const drafts = new DraftSending(
    access,
    live,
    partial<LoggerPort>({
      warn: () => undefined,
    }),
  );
  const tasks = partial<TaskRepository>({
    find: vi.fn(async () => task),
    save: vi.fn(async (each: Task) => {
      saved = each;
    }),
  });

  return new SendMessageHandler(
    partial<DispatchRepository>({
      find: vi.fn(async () =>
        partial<Dispatch>({
          workspaceId: WorkspaceId.of('ws_1'),
          subject: {
            kind: 'task',
            taskId: TaskId.of('task_1'),
            revision: TaskRevision.of(0),
            stationId: REVIEW,
            driver: 'line',
          },
        }),
      ),
    }),
    { inTransaction: (work) => work() } satisfies TransactionPort,
    files,
    drafts,
    new MessageSending(
      tasks,
      partial<LineMapsPort>({
        findByStation: vi.fn(async () => line),
      }),
      dispatch,
      partial<ClockPort>({ now: () => NOW }),
      files,
      access,
      drafts,
      { of: async () => [] },
      { generate: () => 'hold_1' },
      { endedAt: async () => [] },
      shared.processed ?? processedEventsInMemory(),
      new AgentTags({ ofTeam: async () => [] }, access),
    ),
  ).execute(
    new SendMessageCommand(
      RUN.value,
      sentBy,
      body,
      [],
      shared.coAuthors,
      shared.draftGeneration,
      shared.messageId,
      shared.after,
    ),
  );
};

beforeEach(() => {
  saved = undefined;
  typed = ['teammate', OUTSIDER, BYSTANDER];
  dispatched.length = 0;
  announced.length = 0;
});

const lastPosition = (task: Task) =>
  Math.max(-1, ...task.notes.map((note) => note.position.value));

describe('a message with an id from its sender', () => {
  it('is added once, however often it arrives', async () => {
    const processed = processedEventsInMemory();
    const again = { messageId: 'message_1', processed };

    await sendMessage(finished(), undefined, undefined, undefined, again);
    expect(saved).toBeDefined();

    saved = undefined;
    await sendMessage(finished(), undefined, undefined, undefined, again);
    expect(saved).toBeUndefined();
    expect(dispatched).toHaveLength(1);
  });

  it('is told apart from the same words with another id, or from another person', async () => {
    const processed = processedEventsInMemory();

    for (const [person, messageId] of [
      [OWNER.value, 'message_1'],
      [OWNER.value, 'message_2'],
      ['teammate', 'message_1'],
    ] as const) {
      saved = undefined;
      await sendMessage(finished(), undefined, person, undefined, {
        messageId,
        processed,
      });
      expect(saved).toBeDefined();
    }
  });
});

describe('a message that says what its sender saw', () => {
  it('is refused when somebody else wrote after that, saving nothing', async () => {
    const task = finished();

    await expect(
      sendMessage(task, undefined, undefined, undefined, {
        after: lastPosition(task) - 1,
      }),
    ).rejects.toThrow(/Something new came in/);
    expect(saved).toBeUndefined();
  });

  it('is refused when it would stop the run, which a first try may do', async () => {
    const task = handed();

    await expect(
      sendMessage(task, undefined, undefined, undefined, {
        after: lastPosition(task),
      }),
    ).rejects.toThrow(/Something new came in/);
    expect(saved).toBeUndefined();

    await sendMessage(task);
    expect(saved?.onHold).toBe(true);
  });

  it('is added when nothing came after that', async () => {
    const task = finished();

    await sendMessage(task, undefined, undefined, undefined, {
      after: lastPosition(task),
    });
    expect(saved).toBeDefined();
  });

  it('is added when only its sender wrote after that', async () => {
    const seen = finished();
    await sendMessage(seen, 'First.', undefined, null);
    const withOwn = saved;
    saved = undefined;

    if (!withOwn) {
      throw new Error('The first message was not saved.');
    }

    await sendMessage(withOwn, 'Second.', undefined, undefined, {
      after: lastPosition(seen),
    });
    expect(saved).toBeDefined();
  });
});

describe('SendMessageHandler', () => {
  it('starts the station again when a person speaks in the run chat of a task finished there', async () => {
    await sendMessage(finished());

    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]?.stationId).toEqual(REVIEW);
    expect(saved?.currentRunId?.value).toBe('run_2');
    expect(saved?.finished).toBe(false);
    expect(saved?.unacknowledged.map((note) => note.body.value)).toEqual([
      'Rename the flag too.',
    ]);
  });

  it('keeps the person’s words for later when no runner takes the station up', async () => {
    await sendMessage(finished(), 'Rename the flag too.', OWNER.value, null);

    expect(dispatched).toHaveLength(1);
    expect(saved?.running).toBe(false);
    expect(saved?.unacknowledged).toHaveLength(1);
  });

  it('puts the task on hold when a person steers the run working it, stopping that run and starting their turn', async () => {
    await sendMessage(handed());

    expect(saved?.openHold?.by).toEqual(OWNER);
    expect(saved?.assignee).toEqual(OWNER);
    expect(saved?.hasCurrentRun(RUN)).toBe(false);
    expect(dispatched).toHaveLength(1);
    expect(saved?.currentRunId?.value).toBe('run_2');
    expect(saved?.drivenByAPerson(RunId.of('run_2'))).toBe(true);
    expect(saved?.unacknowledged.map((note) => note.form)).toEqual([
      'held',
      'words',
    ]);
    expect(saved?.unacknowledged[1]?.body.value).toBe('Rename the flag too.');
  });

  it('refuses a message from an admin off the team that would put the task on hold, holding nothing', async () => {
    await expect(
      sendMessage(handed(), 'Rename the flag too.', 'admin_off_the_team'),
    ).rejects.toMatchObject({
      kind: 'not-allowed',
      message: expect.stringMatching(
        /Sending a message puts the task on hold and assigns it to you/,
      ) as unknown,
    });
    expect(saved).toBeUndefined();
    expect(dispatched).toEqual([]);
  });

  it('makes a message from the person who holds the task their next turn', async () => {
    const held = handed().heldOnMessage(
      null,
      {
        id: HoldId.of('hold_0'),
        members: TeamMembers.of([OWNER, UserId.of('teammate')]),
        line,
        currentRunStarted: true,
        at: NOW,
      },
      {
        line,
        body: TaskNoteBody.of('Use a bounded queue.'),
        at: NOW,
        voice: Voice.person(OWNER),
      },
      REVIEW,
      { person: OWNER, team: MEMBER, actors: everybodyActs },
    );

    await sendMessage(held, 'Now the docs.');

    expect(saved?.holds).toHaveLength(1);
    expect(dispatched).toHaveLength(1);
    expect(saved?.currentRunId?.value).toBe('run_2');
  });

  it('makes a teammate’s message the next turn while someone else holds the task', async () => {
    const held = handed().heldOnMessage(
      null,
      {
        id: HoldId.of('hold_0'),
        members: TeamMembers.of([OWNER, UserId.of('teammate')]),
        line,
        currentRunStarted: true,
        at: NOW,
      },
      {
        line,
        body: TaskNoteBody.of('Use a bounded queue.'),
        at: NOW,
        voice: Voice.person(OWNER),
      },
      REVIEW,
      { person: OWNER, team: MEMBER, actors: everybodyActs },
    );

    await sendMessage(held, 'Also the docs.', 'teammate');

    expect(saved?.openHold?.by).toEqual(OWNER);
    expect(saved?.assignee).toEqual(OWNER);
    expect(dispatched).toHaveLength(1);
    expect(saved?.currentRunId?.value).toBe('run_2');
  });

  it('refuses the words of a person who does not act on the team while someone holds the task, starting no turn', async () => {
    const held = handed().heldOnMessage(
      null,
      {
        id: HoldId.of('hold_0'),
        members: TeamMembers.of([OWNER, UserId.of('teammate')]),
        line,
        currentRunStarted: true,
        at: NOW,
      },
      {
        line,
        body: TaskNoteBody.of('Use a bounded queue.'),
        at: NOW,
        voice: Voice.person(OWNER),
      },
      REVIEW,
      { person: OWNER, team: MEMBER, actors: everybodyActs },
    );

    await expect(
      sendMessage(held, 'Also the docs.', BYSTANDER),
    ).rejects.toMatchObject({ kind: 'not-allowed' });
    await expect(
      sendMessage(held, 'Also the docs.', OUTSIDER),
    ).rejects.toMatchObject({ kind: 'not-found' });
    expect(saved).toBeUndefined();
    expect(dispatched).toEqual([]);
  });

  it('takes the words as the answer a paused run waits on, resuming that run', async () => {
    await sendMessage(paused(), 'The default one.');

    expect(dispatched).toEqual([]);
    expect(saved?.takesUp(RUN)).toBe(true);
    expect(saved?.pullEvents()).toContainEqual(
      new TaskAnswered(
        TaskId.of('task_1'),
        WorkspaceId.of('ws_1'),
        RUN,
        null,
        NOW,
      ),
    );
  });

  it('answers a conflict once the task has moved on from the run’s station, starting nothing', async () => {
    const closed = handed().moveTo(
      line,
      StationId.of('station_completed'),
      TaskRank.of('j'),
      stationNote('Closed.'),
      { mover: OWNER },
    );

    await expect(sendMessage(closed)).rejects.toMatchObject({
      kind: 'conflict',
    });
    expect(saved).toBeUndefined();
    expect(dispatched).toEqual([]);
  });

  it('takes the words of a teammate the task is not assigned to', async () => {
    await sendMessage(finished(), 'Rename it.', 'teammate');

    expect(
      saved?.unacknowledged.map((note) => note.voice.author?.value),
    ).toEqual(['teammate']);
  });

  it('rejects anyone who cannot see the workspace, starting nothing', async () => {
    await expect(
      sendMessage(finished(), 'Rename it.', OUTSIDER),
    ).rejects.toMatchObject({ kind: 'not-found' });
    expect(saved).toBeUndefined();
    expect(dispatched).toEqual([]);
  });

  it('refuses a workspace member who sees the team but is not on it, starting nothing', async () => {
    await expect(
      sendMessage(finished(), 'Rename it.', BYSTANDER),
    ).rejects.toMatchObject({ kind: 'not-allowed' });
    expect(saved).toBeUndefined();
    expect(dispatched).toEqual([]);
  });

  it('names the people who wrote the shared draft with the sender', async () => {
    await sendMessage(finished(), 'Rename it.', OWNER.value, 'run_2', {
      coAuthors: ['teammate', OWNER.value],
    });

    expect(
      saved?.unacknowledged[0]?.voice.coAuthors.map((each) => each.value),
    ).toEqual(['teammate']);
  });

  it('names no co-author who did not type in the shared draft', async () => {
    typed = [];

    await sendMessage(finished(), 'Rename it.', OWNER.value, 'run_2', {
      coAuthors: ['teammate'],
    });

    expect(saved?.unacknowledged[0]?.voice.coAuthors).toEqual([]);
  });

  it('rejects a co-author who cannot see the workspace', async () => {
    await expect(
      sendMessage(finished(), 'Rename it.', OWNER.value, 'run_2', {
        coAuthors: [OUTSIDER],
      }),
    ).rejects.toMatchObject({ kind: 'invalid' });
    expect(saved).toBeUndefined();
  });

  it('rejects a co-author who is not on the team', async () => {
    await expect(
      sendMessage(finished(), 'Rename it.', OWNER.value, 'run_2', {
        coAuthors: [BYSTANDER],
      }),
    ).rejects.toMatchObject({ kind: 'invalid' });
    expect(saved).toBeUndefined();
  });

  it('rejects more co-authors than a message can name', async () => {
    await expect(
      sendMessage(finished(), 'Rename it.', OWNER.value, 'run_2', {
        coAuthors: Array.from({ length: 21 }, (_, at) => `user_${at + 2}`),
      }),
    ).rejects.toMatchObject({ kind: 'invalid' });
    expect(saved).toBeUndefined();
  });

  it('moves the shared draft on and tells its writers once it is sent', async () => {
    await sendMessage(finished(), 'Rename it.', OWNER.value, 'run_2', {
      draftGeneration: 0,
    });

    expect(saved?.draftGeneration.value).toBe(1);
    expect(announced).toEqual([1]);
  });

  it('refuses a second send of the same shared draft, adding nothing', async () => {
    await expect(
      sendMessage(
        finished().sendDraft(DraftGeneration.of(0)),
        'Rename it.',
        OWNER.value,
        'run_2',
        {
          draftGeneration: 0,
        },
      ),
    ).rejects.toMatchObject({ kind: 'conflict' });
    expect(saved).toBeUndefined();
    expect(announced).toEqual([]);
  });
});
