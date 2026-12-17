import type {
  PulledHunk,
  PullRequestChangesPort,
} from '@change-review/application/ports/pull-request-changes.port';
import type { RunOwnChangesPort } from '@change-review/application/ports/run-own-changes.port';
import type { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import type { ChangeStackRepository } from '@change-review/domain/repositories/change-stack.repository';
import {
  acceptedReferenceOf,
  laterRunsOf,
} from '@change-review/domain/services/accepted-reference';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

const hunksOf = (stack: ChangeStack): readonly PulledHunk[] =>
  stack.diff.files
    .filter((file) => !file.binary)
    .flatMap((file) =>
      file.hunks.map((hunk, index) => {
        const [header = '', ...lines] = hunk.patch.split('\n');

        return {
          repository: stack.repository?.value ?? null,
          path: file.path,
          index,
          header,
          lines,
          pushed: stack.origin.kind === 'push',
        };
      }),
    );

export class PullRequestChanges implements PullRequestChangesPort {
  constructor(
    private readonly stacks: ChangeStackRepository,
    private readonly ownChanges: RunOwnChangesPort,
  ) {}

  async referenceStacks(runId: RunId): Promise<readonly string[]> {
    const ran = await this.stacks.ofRun(runId);
    const taskId = ran.find((each) => each.taskId !== null)?.taskId ?? null;

    if (taskId === null) {
      return [];
    }

    const ofTask = await this.stacks.ofTask(taskId);
    const changed = await this.ownChanges.changedAmong(
      laterRunsOf(ran, ofTask),
    );

    return acceptedReferenceOf(ran, ofTask, changed).map(
      (each) => each.id.value,
    );
  }

  async changeOf(
    stackIds: readonly string[],
  ): Promise<readonly PulledHunk[] | null> {
    const found = await Promise.all(
      stackIds.map((id) => this.stacks.find(ChangeStackId.of(id))),
    );
    const kept = found.filter((each) => each !== null);

    return kept.length === found.length ? kept.flatMap(hunksOf) : null;
  }
}
