import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { LifecycleHooksPort } from '@work/application/ports/lifecycle-hooks.port';
import type { PullRequestsBeingOpenedPort } from '@work/application/ports/pull-requests-being-opened.port';
import type {
  TaskViewDto,
  TaskViewsPort,
} from '@work/application/ports/task-views.port';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import { PullRequestHookDeniedError } from '@work/domain/exceptions/pull-request-hook-denied.error';
import { PullRequestBeingOpened } from '@work/domain/value-objects/pull-request-being-opened.vo';

interface Opening {
  readonly task: Task;
  readonly repository: Repository;
  readonly title: string;
}

/** Ends the hold on pushes to the branch, whatever became of the opening. */
export type OpeningOver = () => Promise<void>;

export class PullRequestOpeningHook {
  constructor(
    private readonly taskViews: TaskViewsPort,
    private readonly hooks: LifecycleHooksPort,
    private readonly pullRequests: PullRequestPort,
    private readonly openings: PullRequestsBeingOpenedPort,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  /** Asks the hooks, and holds pushes to the branch from before they are told what changed until the opening is over. */
  async allows(input: Opening & { runId: RunId | null }): Promise<OpeningOver> {
    return this.decided(
      await this.taskViews.of(input.task.id.value, input.runId?.value ?? null),
      input,
    );
  }

  async allowsNew(input: Opening): Promise<OpeningOver> {
    return this.decided(await this.taskViews.ofNew(input.task), input);
  }

  private async decided(
    view: TaskViewDto | null,
    input: Opening,
  ): Promise<OpeningOver> {
    if (
      !view ||
      !(await this.hooks.listens(view.teamId, 'pull-request.opening'))
    ) {
      return async () => {};
    }

    const opening = PullRequestBeingOpened.begun({
      id: this.ids.generate(),
      workspaceId: input.task.workspaceId,
      repository: input.repository,
      branch: input.task.branch,
      since: this.clock.now(),
    });
    const over = () => this.over(opening);

    await this.openings.begin(opening);

    try {
      await this.asked(view, input);
    } catch (error) {
      await over();
      throw error;
    }

    return over;
  }

  // The mark ends by itself soon, so what became of the opening is never lost over it.
  private async over(opening: PullRequestBeingOpened): Promise<void> {
    await this.openings.end(opening).catch((error: unknown) => {
      this.logger.warn(
        {
          err: error,
          repository: opening.repository.value,
          branch: opening.branch.value,
        },
        'Could not end the hold on pushes while a pull request was opened',
      );
    });
  }

  private async asked(view: TaskViewDto, input: Opening): Promise<void> {
    const changed = await this.pullRequests.changedOn(
      input.task.workspaceId,
      input.repository,
      input.task.branch.value,
      input.task.base?.value ?? null,
    );
    const decision = await this.hooks.before(view, {
      on: 'pull-request.opening',
      pullRequest: null,
      repository: input.repository.value,
      branch: input.task.branch.value,
      title: input.title,
      changed: changed.paths,
      changedComplete: changed.complete,
    });

    if (decision.kind === 'denied') {
      throw new PullRequestHookDeniedError(decision.reason);
    }
  }
}
