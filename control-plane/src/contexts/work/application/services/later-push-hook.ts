import type { PullRequestSummariesPort } from '@github/application/ports/pull-request-summaries.port';
import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import type { RepositoryContentsPort } from '@github/application/ports/repository-contents.port';
import type { RepositorySettingsPort } from '@github/application/ports/repository-settings.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { WantedPushFilesDto } from '@work/application/dto/push-files.dto';
import type { LifecycleHooksPort } from '@work/application/ports/lifecycle-hooks.port';
import type { PullRequestsBeingOpenedPort } from '@work/application/ports/pull-requests-being-opened.port';
import type { PushAnswersPort } from '@work/application/ports/push-answers.port';
import type {
  TaskViewDto,
  TaskViewsPort,
} from '@work/application/ports/task-views.port';
import { PushBlocked } from '@work/application/rendering/push-blocked';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import type { Branch } from '@work/domain/value-objects/branch.vo';
import { FilesOfPush } from '@work/domain/value-objects/files-of-push.vo';
import {
  PushAnswer,
  type PushedRef,
} from '@work/domain/value-objects/push-answer.vo';
import type { RefUpdate } from '@work/domain/value-objects/ref-update.vo';

const EVENT = 'pull-request.opening';

// All branches of a push share it, as the push waits for them together. What the runner listed has it once, and what it left out once more.
const HOOKS_MS = 60_000;

export interface RunPush {
  readonly runId: RunId;
  readonly workspaceId: WorkspaceId;
  readonly repository: Repository;
  readonly updates: readonly RefUpdate[];
}

/** A branch of a push whose open pull request the hooks of a team watch. */
interface WatchedPush {
  readonly pushed: PushedRef;
  readonly task: Task;
  readonly view: TaskViewDto;
  readonly pullRequest: PullRequestUrl;
  readonly hooks: string;
}

/** Asks the hooks before pull-request.opening again when a later push adds files to the open pull request. */
export class LaterPushHook {
  constructor(
    private readonly tasks: TaskRepository,
    private readonly taskViews: TaskViewsPort,
    private readonly hooks: LifecycleHooksPort,
    private readonly answers: PushAnswersPort,
    private readonly openings: PullRequestsBeingOpenedPort,
    private readonly pullRequests: PullRequestPort,
    private readonly summaries: PullRequestSummariesPort,
    private readonly contents: RepositoryContentsPort,
    private readonly settings: RepositorySettingsPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  /** The branches whose files the runner lists before it pushes, each with the commit to list them against. */
  async wanted(push: RunPush): Promise<readonly WantedPushFilesDto[]> {
    const wanted: WantedPushFilesDto[] = [];

    for (const each of await this.watched(push)) {
      const kept = await this.answerTo(each);
      const base = kept && !kept.once ? null : await this.baseOf(push, each);

      if (nonEmpty(base)) {
        wanted.push({ ref: each.pushed.update.ref, base });
      }
    }

    return wanted;
  }

  /** Asks the hooks about each push that adds a file, or whose files are not all known, and keeps what they say. */
  async told(
    push: RunPush,
    listed: ReadonlyMap<string, FilesOfPush>,
  ): Promise<void> {
    const until = this.budget();

    for (const each of await this.watched(push)) {
      const files = listed.get(each.pushed.update.ref);

      if (!files) {
        continue;
      }

      if (!files.asksHooks) {
        await this.answers.keep(
          this.given(each, { denial: null, afterFailure: false }),
        );
        continue;
      }

      const answer = await this.asked(each, files, until);
      await this.answers.keep(answer);

      if (answer.denial !== null) {
        return;
      }
    }
  }

  /** Why the push may not go to GitHub, or null. A push whose files nobody listed counts as one that may change any file. */
  async refusal(push: RunPush): Promise<string | null> {
    if (await this.isBeingOpened(push)) {
      return PushBlocked.byOpening;
    }

    const unanswered: WatchedPush[] = [];
    let denial: string | null = null;

    for (const each of await this.watched(push)) {
      const answer = await this.answerTo(each);

      if (!answer) {
        unanswered.push(each);
        continue;
      }

      if (answer.once) {
        await this.answers.forget(each.pushed);
      }

      denial ??= answer.denial;
    }

    const until = this.budget();

    for (const each of unanswered) {
      denial ??= (await this.asked(each, FilesOfPush.UNKNOWN, until)).denial;
    }

    return denial === null ? null : PushBlocked.byHook(denial);
  }

  private budget(): Date {
    return new Date(this.clock.now().getTime() + HOOKS_MS);
  }

  private branchesOf(
    push: RunPush,
  ): readonly { readonly update: RefUpdate; readonly branch: Branch }[] {
    return push.updates.flatMap((update) =>
      update.target.kind === 'branch'
        ? { update, branch: update.target.branch }
        : [],
    );
  }

  private async isBeingOpened(push: RunPush): Promise<boolean> {
    for (const { branch } of this.branchesOf(push)) {
      const opening = await this.openings.newestOn(
        push.workspaceId,
        push.repository,
        branch,
      );

      if (opening?.holdsPushesAt(this.clock.now())) {
        return true;
      }
    }

    return false;
  }

  private async watched(push: RunPush): Promise<readonly WatchedPush[]> {
    const { runId, workspaceId, repository } = push;
    const watched: WatchedPush[] = [];

    for (const { update, branch } of this.branchesOf(push)) {
      const task = await this.tasks.onBranch(workspaceId, branch);
      const pullRequest = task?.openPullRequestIn(repository);

      if (!task || !pullRequest) {
        continue;
      }

      const run = task.hasCurrentRun(runId) ? runId.value : null;
      // Most teams have no such hook, and need no view of the task.
      const team = await this.taskViews.teamOf(task, run);
      const hooks = nonEmpty(team)
        ? await this.hooks.revisionOf(team, EVENT)
        : null;
      const view =
        hooks === null ? null : await this.taskViews.of(task.id.value, run);

      if (view && hooks !== null) {
        watched.push({
          pushed: { runId, repository, update },
          task,
          view,
          pullRequest,
          hooks,
        });
      }
    }

    return watched;
  }

  private async answerTo(each: WatchedPush): Promise<PushAnswer | null> {
    const answer = await this.answers.to(each.pushed);

    return answer?.countsFor(each.hooks, this.clock.now()) ? answer : null;
  }

  // Null when GitHub does not say, so the hooks are asked without a list.
  private async baseOf(
    { workspaceId, repository }: RunPush,
    { pullRequest, task }: WatchedPush,
  ): Promise<string | null> {
    const { number } = pullRequest;

    try {
      const base =
        (number === null
          ? null
          : (
              await this.pullRequests.mergeabilityOf({
                workspaceId,
                repository,
                number,
              })
            ).base) ??
        task.base?.value ??
        (await this.settings.defaultBranchNameOf(workspaceId, repository));

      return await this.contents.tipOf(workspaceId, repository, base);
    } catch (error) {
      this.logger.warn(
        { err: error, pullRequest: pullRequest.value },
        'Could not read the base of a pull request that a push adds to',
      );

      return null;
    }
  }

  private async asked(
    each: WatchedPush,
    { files, complete }: FilesOfPush,
    until: Date,
  ): Promise<PushAnswer> {
    const { view, task, pullRequest, pushed } = each;
    const summary = firstOf(
      await this.summaries.of(task.workspaceId, [pullRequest]),
    );

    return this.given(
      each,
      await this.hooks.beforePush(
        view,
        {
          on: EVENT,
          pullRequest: pullRequest.value,
          repository: pushed.repository.value,
          branch: task.branch.value,
          title: summary?.title ?? task.title.value,
          changed: files,
          changedComplete: complete,
        },
        until,
      ),
    );
  }

  private given(
    { pushed, task, hooks }: WatchedPush,
    said: { readonly denial: string | null; readonly afterFailure: boolean },
  ): PushAnswer {
    return PushAnswer.given({
      pushed,
      taskId: task.id,
      denial: said.denial,
      hooks,
      once: said.afterFailure,
      at: this.clock.now(),
    });
  }
}
