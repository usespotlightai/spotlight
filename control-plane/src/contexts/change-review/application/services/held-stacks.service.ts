import type { HeldRunStacksPort } from '@change-review/application/ports/held-run-stacks.port';
import type {
  ReviewedTask,
  WorkPort,
} from '@change-review/application/ports/work.port';
import type { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import { ChangeStackVersionConflictError } from '@change-review/domain/exceptions/change-stack-version-conflict.error';
import type { ChangeStackRepository } from '@change-review/domain/repositories/change-stack.repository';
import {
  heldTwinsOf,
  settledStacks,
} from '@change-review/domain/services/held-stacks';
import type { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

/** Lets held change stacks be drafted once someone is about to look at them. */
export class HeldStacks implements HeldRunStacksPort {
  constructor(
    private readonly stacks: ChangeStackRepository,
    private readonly work: WorkPort,
  ) {}

  /** The task's work may have stopped for a person: draft the newest stack of each repository, unless an agent still works. */
  async settled(taskId: TaskId): Promise<void> {
    const task = await this.work.task(taskId);

    if (!task || (await this.working(task))) {
      return;
    }

    await this.wanted(settledStacks(await this.stacks.ofTask(taskId)));
  }

  async viewed(ids: readonly ChangeStackId[]): Promise<void> {
    const found = await Promise.all(ids.map((id) => this.stacks.find(id)));

    await this.wanted(found.filter((each) => each !== null));
  }

  /** A run's work is about to be judged: draft its held stacks, superseded or not, so their checks run (R11-P1-88). */
  async wantOfRun(runId: RunId): Promise<void> {
    await this.wanted(await this.stacks.ofRun(runId));
  }

  /** Copies the layers of a stack just drafted to the held stacks of the same change, so their runs are checked too. */
  async drafted(stackId: ChangeStackId): Promise<void> {
    const ready = await this.stacks.find(stackId);

    if (ready?.taskId) {
      await this.wanted(
        heldTwinsOf(ready, await this.stacks.ofTask(ready.taskId)),
      );
    }
  }

  /** Between two stations no run works, but the task does. A run that asked a person something may work on. */
  private async working(task: ReviewedTask): Promise<boolean> {
    if (task.working) {
      return true;
    }

    const current = task.currentRunId
      ? await this.work.run(task.currentRunId)
      : null;

    return current?.working ?? false;
  }

  private async wanted(stacks: readonly ChangeStack[]): Promise<void> {
    for (const stack of stacks.filter((each) => each.held)) {
      try {
        await this.stacks.save(stack.want());
      } catch (error) {
        if (!(error instanceof ChangeStackVersionConflictError)) {
          throw error;
        }

        const reloaded = await this.stacks.find(stack.id);

        if (reloaded?.held) {
          await this.stacks.save(reloaded.want());
        }
      }
    }
  }
}
