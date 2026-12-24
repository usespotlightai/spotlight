import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { TaskPullRequestSummariesPort } from '@work/application/ports/task-pull-request-summaries.port';
import type {
  TaskReaderPort,
  TaskSummary,
} from '@work/application/ports/task-reader.port';
import {
  ListBoardPullRequestsHandler,
  ListTaskPullRequestsHandler,
} from '@work/application/queries/handlers/list-task-pull-requests.handler';
import {
  ListBoardPullRequestsQuery,
  ListTaskPullRequestsQuery,
} from '@work/application/queries/list-task-pull-requests.query';
import type {
  SeenTeam,
  WorkAccess,
} from '@work/application/services/work-access.service';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { describe, expect, it, vi } from 'vitest';

const MERGED = 'https://github.com/acme/api/pull/7';
const UNSEEN = 'https://github.com/acme/web/pull/3';
const WORKSPACE = WorkspaceId.of('ws_1');

const task: TaskSummary = {
  id: 'task_1',
  revision: 0,
  stationId: 'station_1',
  title: 'Fix the queue',
  description: null,
  attachments: [],
  createdAt: new Date('2026-11-20T09:15:00.000Z'),
  progress: null,
  awaitingReview: null,
  finished: false,
  running: false,
  pullRequests: [MERGED, UNSEEN],
  createdBy: null,
  assignee: null,
  note: null,
  source: null,
  origin: 'person',
  originStationId: null,
  hold: null,
  runNotStarted: null,
  keepsSession: false,
  ranOn: null,
  blocked: false,
  blockedBy: [],
  blocks: [],
  related: [],
};

const reader = (found: TaskSummary | null): TaskReaderPort => ({
  listForTeam: vi.fn(),
  onBoard: vi.fn(),
  findInTeam: vi.fn().mockResolvedValue(found),
});

const seeing = (sees = true): WorkAccess =>
  partial<WorkAccess>({
    seenTeam: vi.fn(async () =>
      sees ? partial<SeenTeam>({ workspaceId: WORKSPACE }) : null,
    ),
  });

const MERGED_SUMMARY = {
  state: 'merged' as const,
  title: 'Fix the queue',
  author: 'octocat',
  authorImage: 'https://github.com/octocat.png?size=64',
  additions: 12,
  deletions: 3,
  changedFiles: 2,
  updatedAt: new Date('2026-11-21T10:00:00.000Z'),
  checks: null,
};

const summaries: TaskPullRequestSummariesPort = {
  of: vi.fn(async () => new Map([[MERGED, MERGED_SUMMARY]])),
};

const handle = (tasks: TaskReaderPort, access = seeing()) =>
  new ListTaskPullRequestsHandler(tasks, summaries, access).execute(
    new ListTaskPullRequestsQuery('team_1', 'task_1', 'user_1'),
  );

describe('ListTaskPullRequestsHandler', () => {
  it('hands back each pull request of the task with its summary, null where GitHub has not told it yet', async () => {
    await expect(handle(reader(task))).resolves.toEqual([
      { url: MERGED, summary: MERGED_SUMMARY },
      { url: UNSEEN, summary: null },
    ]);
    expect(summaries.of).toHaveBeenCalledWith(WORKSPACE, [
      expect.objectContaining({ value: MERGED }),
      expect.objectContaining({ value: UNSEEN }),
    ]);
  });

  it('answers with nothing for a team the caller cannot see', async () => {
    await expect(handle(reader(task), seeing(false))).resolves.toBeNull();
  });

  it('answers with nothing for a task that is not in the team', async () => {
    await expect(handle(reader(null))).resolves.toBeNull();
  });
});

const board = (...items: TaskSummary[]): TaskReaderPort => ({
  listForTeam: vi.fn().mockResolvedValue({ items, next: null }),
  onBoard: vi.fn(),
  findInTeam: vi.fn(),
});

const seeingBoard = (seesTasks = true): WorkAccess =>
  partial<WorkAccess>({
    standingOn: vi.fn(async () =>
      TeamStanding.of({
        seesTeam: seesTasks,
        actsOnTeam: seesTasks,
        memberOfTeam: seesTasks,
      }),
    ),
    seenTeam: vi.fn(async () => partial<SeenTeam>({ workspaceId: WORKSPACE })),
  });

const handleBoard = (tasks: TaskReaderPort, access = seeingBoard()) =>
  new ListBoardPullRequestsHandler(tasks, summaries, access).execute(
    new ListBoardPullRequestsQuery('team_1', 'user_1'),
  );

describe('ListBoardPullRequestsHandler', () => {
  it('hands back each pull request of the board tasks with its task and summary', async () => {
    const other = { ...task, id: 'task_2', pullRequests: [MERGED] };

    await expect(handleBoard(board(task, other))).resolves.toEqual([
      { taskId: 'task_1', url: MERGED, summary: MERGED_SUMMARY },
      { taskId: 'task_1', url: UNSEEN, summary: null },
      { taskId: 'task_2', url: MERGED, summary: MERGED_SUMMARY },
    ]);
  });

  it('reads only the board, not the tasks at completed stations', async () => {
    const tasks = board(task);

    await handleBoard(tasks);

    expect(tasks.listForTeam).toHaveBeenCalledWith(
      expect.objectContaining({ value: 'team_1' }),
      { state: 'board', search: null },
    );
  });

  it('asks GitHub for nothing when no board task has a pull request', async () => {
    vi.mocked(summaries.of).mockClear();

    await expect(
      handleBoard(board({ ...task, pullRequests: [] })),
    ).resolves.toEqual([]);
    expect(summaries.of).not.toHaveBeenCalled();
  });

  it('answers with nothing for a caller who does not see the tasks of the team', async () => {
    const tasks = board(task);

    await expect(handleBoard(tasks, seeingBoard(false))).resolves.toBeNull();
    expect(tasks.listForTeam).not.toHaveBeenCalled();
  });
});
