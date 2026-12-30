import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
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
import { StartTaskOverHandler } from '@work/application/commands/handlers/start-task-over.handler';
import { StartTaskOverCommand } from '@work/application/commands/start-task-over.command';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { TaskDispatching } from '@work/application/services/dispatch-task.service';
import { LineLoader } from '@work/application/services/line-loader.service';
import { workAccessSeeing } from '@work/application/services/work-access.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskStartedOver } from '@work/domain/events/task-started-over.event';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import {
  lineMapOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const transaction: TransactionPort = { inTransaction: (work) => work() };

const at = (id: string, name: string, position: number, harness?: HarnessId) =>
  stationOf({
    id: StationId.of(id),
    key: StationKey.of(name.toLowerCase()),
    name: StationName.of(name),
    position,
    harness,
    kind:
      position === 0 ? 'backlog' : name === 'Completed' ? 'completed' : 'work',
  });

const LINE = lineMapOf({
  id: LineId.of('line_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  key: LineKey.of('delivery'),
  name: LineName.of('Delivery'),
  stations: [
    at('station_1', 'Backlog', 0),
    at('station_2', 'Implementation', 1, HarnessId.of('dev')),
    at('station_3', 'Completed', 2),
  ],
});

const OLD_RUN = RunId.of('run_old');
const NOW = new Date('2026-08-29T12:00:00.000Z');

const added = (stationId = 'station_2') =>
  Task.add({
    line: LINE,
    at: StationId.of(stationId),
    title: TaskTitle.of('Add a Python ingest service'),
    rank: TaskRank.of('i'),
    createdBy: UserId.of('user_1'),
    now: new Date('2026-08-27T09:15:00.000Z'),
    newId: () => 'task_1',
  });

// The run asked a person and ended, keeping its session for the answer to resume.
const waiting = () =>
  added()
    .assignRun(OLD_RUN, LINE)
    .recordSession(OLD_RUN, HarnessSession.of('session_1'), null)
    .askedBy(
      {
        line: LINE,
        body: TaskNoteBody.of(
          'The image has no pip. Restart me on the new one.',
        ),
        at: NOW,
        voice: Voice.station(OLD_RUN),
      },
      OLD_RUN,
    );

let saved: Task | undefined;

const tasks = (found: Task | null) =>
  ({
    add: vi.fn(),
    save: vi.fn(async (task: Task) => {
      saved = task;
    }),
    find: vi.fn(async () => found),
    findUnchanging: vi.fn(),
    findToChange: vi.fn(),
    remove: vi.fn(),
    findByCorrelation: vi.fn(async () => []),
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
    startingFrom: vi.fn(async () => []),
    linkedTo: vi.fn(async () => []),
    blockersAmong: vi.fn(async () => []),
    onBranch: vi.fn(async () => null),
    waitingOnPullRequestsOpenedBefore: vi.fn(async () => []),
    pushedWithoutPullRequestBetween: vi.fn(async () => []),
  }) satisfies TaskRepository;

const lines = {
  find: vi.fn(async () => LINE),
  findByStation: vi.fn(async () => LINE),
  ofWorkspace: vi.fn(async () => []),
  ofTeam: vi.fn(async () => []),
  candidate: vi.fn(),
} satisfies LineMapsPort;

const clock: ClockPort = { now: () => NOW, sleep: async () => {} };

const dispatch: TaskDispatching = {
  runIdFor: async () => RunId.of('run_fresh'),
};

const startOver = (found: Task | null, teamId = 'team_1') =>
  new StartTaskOverHandler(
    tasks(found),
    new LineLoader(
      workAccessSeeing((requested) => requested.value === 'team_1'),
      lines,
    ),
    dispatch,
    transaction,
    clock,
  ).execute(new StartTaskOverCommand(teamId, 'task_1', 'user_1'));

beforeEach(() => {
  saved = undefined;
});

describe('StartTaskOverHandler', () => {
  it('starts a fresh run at the same station, in a new sandbox, without the old session', async () => {
    await startOver(waiting());

    expect(saved?.stationId.value).toBe('station_2');
    expect(saved?.currentRunId?.value).toBe('run_fresh');
    expect(saved?.session).toBeNull();
    expect(saved?.awaitingReview).toBe(false);
  });

  it('closes the question the earlier run asked, so the inbox no longer waits on an answer', async () => {
    const asked = waiting();

    expect(asked.openAsk).not.toBeNull();
    expect(asked.awaitingReview).toBe(true);

    await startOver(asked);

    expect(saved?.openAsk).toBeNull();
    expect(saved?.awaitingReview).toBe(false);
  });

  it('saves the event that replaces the old sandbox in the same transaction', async () => {
    await startOver(waiting());

    expect(
      saved
        ?.pullEvents()
        .filter((each) => each instanceof TaskStartedOver)
        .map((each) => each.taskId),
    ).toEqual([TaskId.of('task_1')]);
  });

  it('refuses a task that no run has worked yet', async () => {
    await expect(startOver(added())).rejects.toMatchObject({
      kind: 'conflict',
    });
    expect(saved).toBeUndefined();
  });

  it('refuses a task in the backlog, where no agent runs', async () => {
    await expect(
      startOver(
        Task.rehydrate({ ...waiting(), stationId: StationId.of('station_1') }),
      ),
    ).rejects.toMatchObject({ kind: 'conflict' });
  });

  it('does not reach a task of a team the caller is not on', async () => {
    await expect(startOver(waiting(), 'team_other')).rejects.toBeDefined();
    expect(saved).toBeUndefined();
  });
});
