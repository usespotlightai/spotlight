// What the oracles of pull requests that GitHub never told of share: tasks that wait on one, or pushed a branch, and the
// service that asks GitHub for them, over ports in memory.
import type { PullRequestReconciliationPort } from '@github/application/ports/pull-request-reconciliation.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { ReconcileTaskPullRequests } from '@work/application/services/reconcile-task-pull-requests.service';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskVersionConflictError } from '@work/domain/exceptions/task-version-conflict.error';
import type {
  TaskPlace,
  TaskRepository,
  TaskShare,
} from '@work/domain/repositories/task.repository';
import {
  lineMapOf,
  repositoryOf,
  routesOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import { RefUpdate } from '@work/domain/value-objects/ref-update.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';

const MINUTE = 60_000;
const START = Date.parse('2026-12-10T09:00:00.000Z');

export const at = (minutes: number): Date => new Date(START + minutes * MINUTE);

const BUILD = StationId.of('station_build');
const WEB = Repository.of('acme/web');

const lineIn = (workspace: string) =>
  lineMapOf({
    id: LineId.of('line_1'),
    workspaceId: WorkspaceId.of(workspace),
    teamId: TeamId.of('team_1'),
    key: LineKey.of('delivery'),
    name: LineName.of('Delivery'),
    repositories: [repositoryOf(WEB)],
    stations: [
      stationOf({
        id: StationId.of('station_triage'),
        key: StationKey.of('triage'),
        name: StationName.of('Triage'),
        position: 0,
        kind: 'backlog',
      }),
      stationOf({
        id: BUILD,
        key: StationKey.of('build'),
        name: StationName.of('Build'),
        position: 1,
        harness: HarnessId.of('dev'),
        routes: routesOf({ ends: true }),
      }),
      stationOf({
        id: StationId.of('station_completed'),
        key: StationKey.of('completed'),
        name: StationName.of('Completed'),
        position: 2,
        kind: 'completed',
      }),
    ],
  });

const LINE = lineIn('ws_1');

const urlOf = (id: string): PullRequestUrl =>
  PullRequestUrl.of(
    `https://github.com/acme/web/pull/${Number(id.replace(/\D/g, '')) || 1}`,
  );

// `id` is a number after `task_`, as its pull request has the same one.
export const lostTask = (input: {
  id: string;
  workspace: string;
  // In minutes from the start. One of them.
  openedAt?: number;
  pushedAt?: number;
}): Task => {
  const task = Task.add({
    line: lineIn(input.workspace),
    at: BUILD,
    // Its branch is named after its title.
    title: TaskTitle.of(`Fix ${input.id}`),
    rank: TaskRank.of('i'),
    createdBy: UserId.of('user_ann'),
    now: at(-10_000),
    newId: () => input.id,
  });

  if (input.openedAt !== undefined) {
    return task.recordFoundBranchPullRequest(
      urlOf(input.id),
      at(input.openedAt),
      LINE,
    );
  }

  return input.pushedAt === undefined
    ? task
    : task.pushedTo(
        WEB,
        [
          RefUpdate.of({
            ref: `refs/heads/${task.branch.value}`,
            from: '0'.repeat(40),
            to: 'a'.repeat(40),
          }),
        ],
        at(input.pushedAt),
      );
};

export interface Asked {
  readonly task: string;
  readonly for: 'its pull request' | 'its branch';
}

export const asksGitHub = (input: {
  tasks: readonly Task[];
  // What GitHub has: the tasks whose pull request is closed there, and those that have one at all.
  closed: ReadonlySet<string>;
  onGitHub: ReadonlySet<string>;
  // Called before each answer, and throws what GitHub answers instead.
  answering: (asked: Asked) => void;
  // Called before a task is saved, and says whether another changed it first.
  isChangedFirst?: (task: string) => boolean;
}): {
  readonly tick: (minutes: number) => Promise<number>;
  readonly owning: () => readonly string[];
  // How many failures were reported as faults of Spotlight.
  readonly faults: () => number;
} => {
  const stored = new Map(input.tasks.map((each) => [each.id.value, each]));
  const applied = new Set<string>();
  let now = 0;
  const clock = { now: () => at(now), sleep: async () => {} };
  const quiet = (): void => {};
  const logger: LoggerPort = {
    debug: quiet,
    info: quiet,
    warn: quiet,
    error: quiet,
  };

  // One of each workspace before a second of any, as the database gives them.
  const shared = (
    share: TaskShare,
    which: (task: Task) => boolean,
  ): readonly TaskPlace[] => {
    const nth = new Map<string, number>();

    return [...stored.values()]
      .filter(
        (each) =>
          which(each) &&
          !share.exceptTasks.some((one) => one.equals(each.id)) &&
          !share.exceptWorkspaces.some((one) => one.equals(each.workspaceId)),
      )
      .map((task) => {
        const place = (nth.get(task.workspaceId.value) ?? 0) + 1;

        nth.set(task.workspaceId.value, place);

        return { task, place };
      })
      .filter(({ place }) => place <= share.ofEachWorkspace)
      .sort((one, other) => one.place - other.place)
      .slice(0, share.max)
      .map(({ task }) => ({ id: task.id, workspaceId: task.workspaceId }));
  };
  const tasks = partial<TaskRepository>({
    find: async ({ value }) => stored.get(value) ?? null,
    save: async (task) => {
      if (input.isChangedFirst?.(task.id.value)) {
        throw new TaskVersionConflictError(task.id.value);
      }
      stored.set(task.id.value, task);
    },
    waitingOnPullRequestsOpenedBefore: async (before, share) =>
      shared(
        share,
        (task) =>
          !applied.has(task.id.value) &&
          task.ownedPullRequests.some((each) => each.openedAt < before),
      ),
    pushedWithoutPullRequestBetween: async (since, before, share) =>
      shared(
        share,
        (task) =>
          task.ownedPullRequests.length === 0 &&
          task.pushedHeads.some(
            ({ pushedAt }) => pushedAt >= since && pushedAt < before,
          ),
      ),
  });
  const reconciliation: PullRequestReconciliationPort = {
    reconcile: async (workspace, url) => {
      const id = `task_${url.number}`;

      if (stored.get(id)?.workspaceId.equals(workspace) !== true) {
        throw new Error('no access');
      }
      input.answering({ task: id, for: 'its pull request' });

      if (!input.closed.has(id) || applied.has(id)) {
        return false;
      }
      applied.add(id);

      return true;
    },
    newestFromBranch: async (workspace, repository, branch) => {
      const task = [...stored.values()].find(
        (each) =>
          each.branch.value === branch && each.workspaceId.equals(workspace),
      );

      if (!task || !repository.equals(WEB)) {
        throw new Error('no such branch');
      }
      input.answering({ task: task.id.value, for: 'its branch' });

      return input.onGitHub.has(task.id.value) ? urlOf(task.id.value) : null;
    },
  };
  const entries = entriesApart(() => at(now));
  const service = new ReconcileTaskPullRequests(
    tasks,
    partial<LineMapsPort>({
      findByStation: async (station) => (station.equals(BUILD) ? LINE : null),
    }),
    reconciliation,
    { inTransaction: (work) => work() },
    clock,
    logger,
    entries.apart,
  );

  return {
    tick: async (minutes) => {
      now = minutes;

      return service.reconcile();
    },
    faults: () => entries.reported.length,
    owning: () =>
      [...stored.values()]
        .filter((each) => each.ownedPullRequests.length > 0)
        .map((each) => each.id.value)
        .sort(),
  };
};
