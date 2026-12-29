import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import { UpstreamLimitError } from '@shared-kernel/application/errors/upstream-limit.error';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type {
  HeldPullRequest,
  OpenedPullRequest,
  ReconciledOpening,
} from '@work/application/dto/pull-request.dto';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { PullRequestOpeningHoldsPort } from '@work/application/ports/pull-request-opening-holds.port';
import type {
  OpeningOver,
  PullRequestOpeningHook,
} from '@work/application/services/pull-request-opening-hook';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import { UnknownStationError } from '@work/domain/exceptions/unknown-station.error';
import { UnknownTaskError } from '@work/domain/exceptions/unknown-task.error';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import type { OpeningReconciliation } from '@work/domain/value-objects/opening-reconciliation';
import { PullRequestOpeningHold } from '@work/domain/value-objects/pull-request-opening-hold.vo';
import type { PullRequestTitle } from '@work/domain/value-objects/pull-request-title.vo';
import { RepositoryName } from '@work/domain/value-objects/repository-name.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

interface PullRequestFor {
  readonly runId: RunId;
  readonly taskId: TaskId;
  readonly stationId: StationId;
}

interface PullRequestInput {
  readonly title: PullRequestTitle;
  readonly body: string | null;
  readonly repository: string | null;
}

export class OpenPullRequest {
  constructor(
    private readonly tasks: TaskRepository,
    private readonly lines: LineMapsPort,
    private readonly pullRequests: PullRequestPort,
    private readonly transaction: TransactionPort,
    private readonly openingHook: PullRequestOpeningHook,
    private readonly clock: ClockPort,
    private readonly holds: PullRequestOpeningHoldsPort,
    private readonly logger: LoggerPort,
  ) {}

  /** Opens the task's pull request, or edits the one open; GitHub's API limit holds an opening for Spotlight to make once it resets. */
  async open(
    target: PullRequestFor,
    input: PullRequestInput,
  ): Promise<OpenedPullRequest | HeldPullRequest> {
    const task = await this.found(target.taskId);
    const line = await this.lines.findByStation(target.stationId);

    if (!line) {
      throw new UnknownStationError(target.stationId.value);
    }

    const named =
      input.repository === null ? null : RepositoryName.of(input.repository);
    const repository = line.opening(named);
    const step = task.pullRequestStep(repository);

    if (step.kind !== 'open') {
      await this.pullRequests.edit({
        workspaceId: task.workspaceId,
        pullRequest: step.pullRequest,
        title: input.title.value,
        body: input.body,
      });

      return { url: step.pullRequest.value };
    }

    const over = await this.openingHook.allows({
      task,
      runId: target.runId,
      repository,
      title: input.title.value,
    });

    try {
      return await this.openedNow(target, input, { task, line, repository });
    } finally {
      await over();
    }
  }

  private async openedNow(
    target: PullRequestFor,
    input: PullRequestInput,
    {
      task,
      line,
      repository,
    }: {
      readonly task: Task;
      readonly line: LineMap;
      readonly repository: Repository;
    },
  ): Promise<OpenedPullRequest | HeldPullRequest> {
    let opened: { readonly url: string };

    try {
      opened = await this.pullRequests.open({
        workspaceId: task.workspaceId,
        repository,
        branch: task.branch.value,
        base: task.base?.value ?? null,
        title: input.title.value,
        body: input.body ?? '',
      });
    } catch (error) {
      if (!(error instanceof UpstreamLimitError)) {
        throw error;
      }

      const hold = PullRequestOpeningHold.placed({
        taskId: task.id,
        repository,
        runId: target.runId,
        stationId: target.stationId,
        title: input.title,
        body: input.body ?? '',
        resetsAt: error.resetsAt,
        now: this.clock.now(),
      });

      await this.holds.hold(hold);

      return { heldUntil: hold.until };
    }

    await this.holds.release(task.id, repository);

    return this.transaction.inTransaction(async () => {
      const current = await this.found(target.taskId);

      const already = current.pullRequestIn(repository);

      if (already) {
        return { url: already.value };
      }

      const marked = current.recordPullRequest(
        target.runId,
        PullRequestUrl.of(opened.url),
        this.clock.now(),
        line,
      );

      await this.tasks.save(marked);

      return opened;
    });
  }

  /** Settles an opening whose outcome Spotlight did not learn, from the newest pull request GitHub has from the task's branch (Task.reconcileOpening). GitHub not answering throws. */
  async reconcile(
    target: PullRequestFor,
    input: Pick<PullRequestInput, 'title' | 'repository'>,
    startedAt: Date,
  ): Promise<ReconciledOpening> {
    const task = await this.found(target.taskId);
    const line = await this.lines.findByStation(target.stationId);

    if (!line) {
      throw new UnknownStationError(target.stationId.value);
    }

    const repository = line.opening(
      input.repository === null ? null : RepositoryName.of(input.repository),
    );

    const opening = { repository, title: input.title.value, startedAt };
    const first = task.reconcileOpening(
      target.runId,
      opening,
      null,
      this.clock.now(),
      line,
    );

    if (first.kind !== 'look-up') {
      return this.settledOpening(first);
    }

    const newest = await this.pullRequests.newestFromBranch(
      task.workspaceId,
      repository,
      task.branch.value,
    );

    return this.transaction.inTransaction(async () => {
      const current = await this.found(target.taskId);
      const reconciled = current.reconcileOpening(
        target.runId,
        opening,
        {
          newest: newest && {
            url: newest.url,
            open: newest.state === 'open',
            openedAt: newest.openedAt,
            base: newest.base,
            title: newest.title,
            authorIsBot: newest.authorIsBot,
          },
        },
        this.clock.now(),
        line,
      );

      return this.settledOpening(reconciled);
    });
  }

  private async settledOpening(
    reconciled: OpeningReconciliation<Task>,
  ): Promise<ReconciledOpening> {
    if (reconciled.kind === 'opened') {
      await this.tasks.save(reconciled.task);

      return { kind: 'opened', url: reconciled.pullRequest.value };
    }

    // GitHub's answer was given, so a lookup asked for again tells nothing more.
    return reconciled.kind === 'look-up' ? { kind: 'unknown' } : reconciled;
  }

  /** Opens a pull request GitHub's API limit held, once due; GitHub refusing it again holds it until the next reset. */
  async openHeld(hold: PullRequestOpeningHold): Promise<void> {
    const task = await this.tasks.find(hold.taskId);
    // The line of the station the run asked at, as the run's own opening records it.
    const line = await this.lines.findByStation(hold.stationId);

    if (!task || !line || !task.takesHeldPullRequestIn(hold.repository)) {
      await this.holds.release(hold.taskId, hold.repository);
      return;
    }

    let over: OpeningOver;

    try {
      over = await this.openingHook.allows({
        task,
        runId: hold.runId,
        repository: hold.repository,
        title: hold.title.value,
      });
    } catch (error) {
      await this.heldAgain(hold, error);
      return;
    }

    try {
      await this.openHeldNow(hold, task, line);
    } finally {
      await over();
    }
  }

  private async openHeldNow(
    hold: PullRequestOpeningHold,
    task: Task,
    line: LineMap,
  ): Promise<void> {
    let opened: { readonly url: string };

    try {
      opened = await this.pullRequests.open({
        workspaceId: task.workspaceId,
        repository: hold.repository,
        branch: task.branch.value,
        base: task.base?.value ?? null,
        title: hold.title.value,
        body: hold.body,
      });
    } catch (error) {
      await this.heldAgain(hold, error);
      return;
    }

    await this.transaction.inTransaction(async () => {
      const current = await this.found(hold.taskId);

      if (current.takesHeldPullRequestIn(hold.repository)) {
        await this.tasks.save(
          current.heldPullRequestOpened(
            PullRequestUrl.of(opened.url),
            this.clock.now(),
            line,
          ),
        );
      }
    });
    await this.holds.release(hold.taskId, hold.repository);
  }

  // A limit, or GitHub not answering, waits for the next try; anything else ends the hold, said on the task, as the run was told Spotlight would open it.
  private async heldAgain(
    hold: PullRequestOpeningHold,
    error: unknown,
  ): Promise<void> {
    const now = this.clock.now();
    const again =
      error instanceof UpstreamError && error.retryable
        ? hold.heldAgain(
            error instanceof UpstreamLimitError ? error.resetsAt : now,
            now,
          )
        : null;

    if (again) {
      await this.holds.hold(again);
      return;
    }

    this.logger.warn(
      {
        err: error,
        taskId: hold.taskId.value,
        repository: hold.repository.value,
      },
      'Spotlight could not open a pull request GitHub’s API limit held',
    );
    await this.holds.release(hold.taskId, hold.repository);
    await this.transaction.inTransaction(async () => {
      const current = await this.tasks.find(hold.taskId);
      const line = current
        ? await this.lines.findByStation(current.stationId)
        : null;

      if (line && current?.takesHeldPullRequestIn(hold.repository)) {
        await this.tasks.save(
          current.notedByStation({
            line,
            body: TaskNoteBody.heldPullRequestNotOpened(
              hold.repository,
              error instanceof Error ? error.message : String(error),
            ),
            at: now,
            voice: Voice.station(),
          }),
        );
      }
    });
  }

  private async found(taskId: TaskId): Promise<Task> {
    const task = await this.tasks.find(taskId);

    if (!task) {
      throw new UnknownTaskError(taskId.value);
    }

    return task;
  }
}
