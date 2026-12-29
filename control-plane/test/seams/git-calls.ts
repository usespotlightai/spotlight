// What the oracles of git calls share: a task on a line with two repositories, and the service that carries the calls of its
// runs to GitHub.
import type { RepositoryGitPort } from '@github/application/ports/repository-git.port';
import type { LeasedWork } from '@runners/application/ports/runners.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { ReceivePackPort } from '@work/application/ports/receive-pack.port';
import type { LeasedReviewWork } from '@work/application/ports/review-work-access.port';
import { runLeasesOver } from '@work/application/ports/runs.fake-spec';
import { CarryGitCall } from '@work/application/services/carry-git-call.service';
import { laterPushes } from '@work/application/services/later-push-hook.fake-spec';
import {
  dispatchesOf,
  leasedRunFor,
  runWorksOver,
} from '@work/application/services/run-works.fake-spec';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { Dispatch } from '@work/domain/aggregates/dispatch.aggregate';
import { Task } from '@work/domain/aggregates/task.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import {
  lineMapOf,
  repositoryOf,
  routesOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';

export const RUN: RunId = RunId.of('run_1');
export const RUNNER: RunnerId = RunnerId.of('runner_1');
export const START: Date = new Date('2026-12-01T09:00:00.000Z');

const lineOf = (id: string, repositories: readonly string[]): LineMap =>
  lineMapOf({
    id: LineId.of(`line_${id}`),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    key: LineKey.of(id),
    name: LineName.of(id),
    repositories: repositories.map((each) => repositoryOf(Repository.of(each))),
    stations: [
      stationOf({
        id: StationId.of(`${id}_backlog`),
        key: StationKey.of('backlog'),
        name: StationName.of('Backlog'),
        position: 0,
        kind: 'backlog',
      }),
      stationOf({
        id: StationId.of(`${id}_build`),
        key: StationKey.of('build'),
        name: StationName.of('Build'),
        position: 1,
        harness: HarnessId.of('dev'),
        routes: routesOf({ ends: true }),
      }),
      stationOf({
        id: StationId.of(`${id}_completed`),
        key: StationKey.of('completed'),
        name: StationName.of('Completed'),
        position: 2,
        kind: 'completed',
      }),
    ],
  });

// The task starts on the first line, and may go on to the second.
const LINES: Readonly<Record<string, LineMap>> = {
  delivery: lineOf('delivery', ['acme/web', 'acme/api']),
  docs: lineOf('docs', ['acme/web', 'acme/docs']),
};

export const aTaskOf = (line: 'delivery' | 'docs'): Task =>
  Task.rehydrate({
    ...Task.add({
      line: LINES[line] ?? lineOf(line, []),
      at: StationId.of(`${line}_build`),
      title: TaskTitle.of('Fix the queue'),
      rank: TaskRank.of('i'),
      createdBy: UserId.of('user_ann'),
      now: START,
      newId: () => 'task_1',
    }),
    currentRunId: line === 'delivery' ? RUN : null,
  });

export const carrying = (input: {
  dispatch: Dispatch;
  requested: 'task' | 'chat' | 'trial';
  tasks: TaskRepository;
  chat?: Chat;
  // What the runner holds, and the review work behind it unless that lease has ended.
  held: LeasedWork | null;
  reviewing?: LeasedReviewWork | null;
  isConnected?: boolean;
  git: RepositoryGitPort;
  receivePack: ReceivePackPort;
  clock: ClockPort;
  logger: LoggerPort;
}): CarryGitCall => {
  const { held, chat } = input;

  return new CarryGitCall(
    runWorksOver(
      runLeasesOver(() =>
        held?.kind === 'run' ? leasedRunFor(RUN, 'dev', input.requested) : null,
      ),
      input.tasks,
      partial<ChatRepository>({
        find: async ({ value }) =>
          chat && value === chat.id.value ? chat : null,
      }),
      partial<LineMapsPort>({
        findByStation: async ({ value }) =>
          LINES[value.split('_')[0] ?? ''] ?? null,
      }),
      dispatchesOf(input.dispatch),
      input.clock,
    ),
    {
      isConnected: async (workspace) =>
        workspace.value === 'ws_1' && input.isConnected !== false,
    },
    input.git,
    {
      leasedWork: async (work, runner) =>
        held &&
        work.kind === held.kind &&
        work.id === held.id &&
        runner.equals(RUNNER)
          ? (input.reviewing ?? null)
          : null,
    },
    { leaseOf: async (runner) => (runner.equals(RUNNER) ? held : null) },
    input.receivePack,
    laterPushes().hook,
    input.clock,
    input.logger,
  );
};
