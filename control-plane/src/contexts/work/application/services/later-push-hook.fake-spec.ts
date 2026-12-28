import type { PullRequestSummariesPort } from '@github/application/ports/pull-request-summaries.port';
import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import type { RepositoryContentsPort } from '@github/application/ports/repository-contents.port';
import type { RepositorySettingsPort } from '@github/application/ports/repository-settings.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { lastOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type {
  LifecycleHooksPort,
  PullRequestHookEvent,
  PushHookDecision,
} from '@work/application/ports/lifecycle-hooks.port';
import type { PullRequestsBeingOpenedPort } from '@work/application/ports/pull-requests-being-opened.port';
import type { PushAnswersPort } from '@work/application/ports/push-answers.port';
import type {
  TaskViewDto,
  TaskViewsPort,
} from '@work/application/ports/task-views.port';
import {
  LaterPushHook,
  type RunPush,
} from '@work/application/services/later-push-hook';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import type { Branch } from '@work/domain/value-objects/branch.vo';
import type { PullRequestBeingOpened } from '@work/domain/value-objects/pull-request-being-opened.vo';
import type {
  PushAnswer,
  PushedRef,
} from '@work/domain/value-objects/push-answer.vo';
import { RefUpdate } from '@work/domain/value-objects/ref-update.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';

export const API = Repository.of('acme/api');
const RUN = RunId.of('run_1');
const FROM = 'a'.repeat(40);
const TO = 'b'.repeat(40);
export const BASE = 'c'.repeat(40);

const WORKSPACE = WorkspaceId.of('ws_1');

export const pushOf = (...branches: readonly string[]): RunPush => ({
  runId: RUN,
  workspaceId: WORKSPACE,
  repository: API,
  updates: branches.map((branch) =>
    RefUpdate.of({ ref: `refs/heads/${branch}`, from: FROM, to: TO }),
  ),
});

const answersInMemory = (): PushAnswersPort & {
  readonly kept: Map<string, PushAnswer>;
} => {
  const kept = new Map<string, PushAnswer>();
  const keyOf = ({ runId, repository, update }: PushedRef) =>
    [
      runId.value,
      repository.value,
      update.ref,
      update.from.value,
      update.to.value,
    ].join(' ');

  return {
    kept,
    keep: async (answer) => {
      kept.set(keyOf(answer.pushed), answer);
    },
    to: async (pushed) => kept.get(keyOf(pushed)) ?? null,
    forget: async (pushed) => {
      kept.delete(keyOf(pushed));
    },
  };
};

export const openingsInMemory = (): PullRequestsBeingOpenedPort & {
  readonly marks: Map<string, PullRequestBeingOpened>;
} => {
  const marks = new Map<string, PullRequestBeingOpened>();

  return {
    marks,
    begin: async (opening) => {
      marks.set(opening.id, opening);
    },
    newestOn: async (workspaceId, repository, branch) =>
      lastOf(
        [...marks.values()]
          .filter(
            (each) =>
              each.workspaceId.equals(workspaceId) &&
              each.repository.equals(repository) &&
              each.branch.equals(branch),
          )
          .sort((one, other) => one.since.getTime() - other.since.getTime()),
      ) ?? null,
    end: async (opening) => {
      marks.delete(opening.id);
    },
  };
};

interface LaterPushes {
  readonly hook: LaterPushHook;
  readonly state: {
    now: Date;
    hooks: string | null;
    isOpen: boolean;
    isCurrentRun: boolean;
    base: string | null;
    isGitHubDown: boolean;
    says: (event: PullRequestHookEvent) => PushHookDecision;
  };
  readonly answers: ReturnType<typeof answersInMemory>;
  readonly openings: ReturnType<typeof openingsInMemory>;
  readonly asked: readonly (PullRequestHookEvent & { readonly until: Date })[];
  // The run that each view of a task was read for.
  readonly views: readonly (string | null)[];
}

/** The hooks before a pull request over a branch "fix/…" of a task, whose pull request in acme/api is open. */
export const laterPushes = (): LaterPushes => {
  const answers = answersInMemory();
  const openings = openingsInMemory();
  const asked: (PullRequestHookEvent & { readonly until: Date })[] = [];
  const views: (string | null)[] = [];
  const state: LaterPushes['state'] = {
    now: new Date('2026-12-28T09:00:00.000Z'),
    hooks: 'hook_1@1',
    isOpen: true,
    isCurrentRun: true,
    base: 'main',
    isGitHubDown: false,
    says: () => ({
      denial: null,
      afterFailure: false,
    }),
  };
  const taskOn = (branch: Branch): Task | null =>
    branch.value.startsWith('fix/')
      ? partial<Task>({
          id: TaskId.of(`task ${branch.value}`),
          workspaceId: WORKSPACE,
          branch,
          base: null,
          title: TaskTitle.of('Fix the queue'),
          hasCurrentRun: (runId) => state.isCurrentRun && runId.equals(RUN),
          openPullRequestIn: (repository) =>
            state.isOpen && repository.equals(API)
              ? PullRequestUrl.of('https://github.com/acme/api/pull/7')
              : null,
        })
      : null;

  const hook = new LaterPushHook(
    partial<TaskRepository>({
      onBranch: async (_workspaceId, branch) => taskOn(branch),
    }),
    partial<TaskViewsPort>({
      teamOf: async () => 'team_1',
      of: async (taskId, runId) => {
        views.push(runId);
        return partial<TaskViewDto>({ taskId, runId, teamId: 'team_1' });
      },
    }),
    partial<LifecycleHooksPort>({
      revisionOf: async () => state.hooks,
      beforePush: async (_task, event, until) => {
        asked.push({ ...event, until });
        return state.says(event);
      },
    }),
    answers,
    openings,
    partial<PullRequestPort>({
      mergeabilityOf: async () => {
        if (state.isGitHubDown) {
          throw new Error('GitHub gave no answer');
        }
        return {
          state: 'open',
          mergeable: true,
          branch: null,
          base: state.base,
          head: null,
        };
      },
    }),
    partial<PullRequestSummariesPort>({ of: async () => [] }),
    partial<RepositoryContentsPort>({
      tipOf: async (_workspaceId, _repository, branch) =>
        branch === 'main' ? BASE : null,
    }),
    partial<RepositorySettingsPort>({
      defaultBranchNameOf: async () => 'main',
    }),
    { now: () => state.now, sleep: async () => {} },
    partial<LoggerPort>({ warn: () => {} }),
  );

  return { hook, state, answers, openings, asked, views };
};
