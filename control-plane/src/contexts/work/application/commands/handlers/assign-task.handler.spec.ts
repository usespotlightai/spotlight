import { ApplicationError } from '@shared-kernel/application/errors/application-error';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { AssignTaskCommand } from '@work/application/commands/assign-task.command';
import { AssignTaskHandler } from '@work/application/commands/handlers/assign-task.handler';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { TaskPlacementsPort } from '@work/application/ports/task-placements.port';
import { workAccessSeeing } from '@work/application/services/work-access.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { AssigneeWithoutAccessError } from '@work/domain/exceptions/assignee-without-access.error';
import { TeamMembershipRequiredError } from '@work/domain/exceptions/team-membership-required.error';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import {
  lineMapOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { TeamActors } from '@work/domain/value-objects/team-actors.vo';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const transaction: TransactionPort = { inTransaction: (work) => work() };

const MEMBERS = [UserId.of('user_1'), UserId.of('user_2')];

const seeing = (
  viewers: readonly string[] = ['user_1', 'user_2'],
  outsideTheTeam: readonly string[] = [],
  actors = TeamActors.of(MEMBERS),
) =>
  workAccessSeeing(
    (teamId, viewer) =>
      teamId.value === 'team_1' && viewers.includes(viewer.value),
    {
      members: MEMBERS,
      onTeam: (_, viewer) => !outsideTheTeam.includes(viewer.value),
      actors,
    },
  );

const delivery = (
  workspaceId = 'ws_1',
  backlogId = 'station_1',
  teamId = 'team_1',
) =>
  lineMapOf({
    id: LineId.of('line_1'),
    workspaceId: WorkspaceId.of(workspaceId),
    teamId: TeamId.of(teamId),
    key: LineKey.of('delivery'),
    name: LineName.of('Delivery'),
    stations: [
      stationOf({
        id: StationId.of(backlogId),
        key: StationKey.of('backlog'),
        name: StationName.of('Backlog'),
        position: 0,
        color: '#a3a8b0',
        kind: 'backlog',
      }),
      stationOf({
        id: StationId.of('station_completed'),
        key: StationKey.of('completed'),
        name: StationName.of('Completed'),
        position: 1,
        color: '#a3a8b0',
        kind: 'completed',
      }),
    ],
  });

const task = (workspaceId = 'ws_1') =>
  Task.add({
    line: delivery(workspaceId),
    at: StationId.of('station_1'),
    title: TaskTitle.of('Fix the queue'),
    rank: TaskRank.of('i'),
    now: new Date('2026-08-27T09:15:00.000Z'),
    newId: () => 'task_1',
  });

let saved: Task | undefined;

const tasks = (found: Task | null = task()) =>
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
    waitingOnPullRequestsOpenedBefore: vi.fn(async () => []),
    pushedWithoutPullRequestBetween: vi.fn(async () => []),
    startingFrom: vi.fn(async () => []),
    linkedTo: vi.fn(async () => []),
    blockersAmong: vi.fn(async () => []),
    onBranch: vi.fn(async () => null),
  }) satisfies TaskRepository & TaskPlacementsPort;

const lines = (teamId = 'team_1') =>
  partial<LineMapsPort>({
    findByStation: vi.fn(async () => delivery('ws_1', 'station_1', teamId)),
  });

const assign = (
  assigneeId: string | null,
  viewerId = 'user_1',
  stored: TaskRepository = tasks(),
  board: LineMapsPort = lines(),
) =>
  new AssignTaskHandler(stored, seeing(), transaction, board).execute(
    new AssignTaskCommand('team_1', 'task_1', assigneeId, viewerId),
  );

describe('AssignTaskHandler', () => {
  beforeEach(() => {
    saved = undefined;
  });

  it('gives a task to a team member', async () => {
    await assign('user_2');

    expect(saved?.assignee?.value).toBe('user_2');
  });

  it('takes a task back to unclaimed', async () => {
    const stored = tasks(
      task().assign(UserId.of('user_2'), TeamMembers.of(MEMBERS)),
    );

    await assign(null, 'user_1', stored);

    expect(saved?.assignee).toBeNull();
  });

  it('does not give work to someone not on the team', async () => {
    await expect(assign('user_stranger')).rejects.toThrow(ApplicationError);
  });

  it('does not give work to a team member who is suspended, and says why', async () => {
    const handler = new AssignTaskHandler(
      tasks(),
      seeing(undefined, [], TeamActors.of([UserId.of('user_1')])),
      transaction,
      lines(),
    );

    await expect(
      handler.execute(
        new AssignTaskCommand('team_1', 'task_1', 'user_2', 'user_1'),
      ),
    ).rejects.toMatchObject({
      message:
        'This person no longer has access to the workspace. Choose another team member.',
      refusal: expect.any(AssigneeWithoutAccessError) as unknown,
    });
    expect(saved).toBeUndefined();
  });

  it('turns away a viewer who does not see the team', async () => {
    await expect(assign('user_2', 'user_outsider')).rejects.toThrow(
      ApplicationError,
    );
  });

  it('refuses a workspace member who sees the team but is not on it, changing nothing', async () => {
    const handler = new AssignTaskHandler(
      tasks(),
      seeing(['user_1', 'user_2', 'user_bystander'], ['user_bystander']),
      transaction,
      lines(),
    );

    await expect(
      handler.execute(
        new AssignTaskCommand('team_1', 'task_1', 'user_2', 'user_bystander'),
      ),
    ).rejects.toMatchObject({
      refusal: expect.any(TeamMembershipRequiredError) as unknown,
    });
    expect(saved).toBeUndefined();
  });

  it('lets a workspace admin assign, though not on the team’s roster', async () => {
    const handler = new AssignTaskHandler(
      tasks(),
      seeing(['user_1', 'user_2', 'user_admin']),
      transaction,
      lines(),
    );

    await handler.execute(
      new AssignTaskCommand('team_1', 'task_1', 'user_2', 'user_admin'),
    );

    expect(saved?.assignee?.value).toBe('user_2');
  });

  it('turns away a task the team does not have, before it changes anything', async () => {
    await expect(
      assign('user_2', 'user_1', tasks(), lines('team_other')),
    ).rejects.toThrow(ApplicationError);
    expect(saved).toBeUndefined();
  });
});
