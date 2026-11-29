import type { PullRequestChangesPort } from '@change-review/application/ports/pull-request-changes.port';
import type { PulledChangesPort } from '@replays/application/ports/pulled-changes.port';
import type { JudgedHunk } from '@replays/domain/services/judge-evidence';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class PulledChanges implements PulledChangesPort {
  constructor(private readonly changes: PullRequestChangesPort) {}

  referenceStacks(run: RunId): Promise<readonly string[]> {
    return this.changes.referenceStacks(run);
  }

  async hunksOf(
    stacks: readonly string[],
  ): Promise<readonly JudgedHunk[] | null> {
    const pulled = await this.changes.hunksOf(stacks);

    return pulled === null
      ? null
      : pulled.map((each) => ({
          id: `${each.repository === null ? '' : `${each.repository}:`}${each.path}#${each.index}`,
          path: each.path,
          header: each.header,
          lines: each.lines,
        }));
  }
}
