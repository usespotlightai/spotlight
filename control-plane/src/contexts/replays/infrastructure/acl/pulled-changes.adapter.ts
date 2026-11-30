import type { PullRequestChangesPort } from '@change-review/application/ports/pull-request-changes.port';
import type {
  PulledChange,
  PulledChangesPort,
} from '@replays/application/ports/pulled-changes.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class PulledChanges implements PulledChangesPort {
  constructor(private readonly changes: PullRequestChangesPort) {}

  referenceStacks(run: RunId): Promise<readonly string[]> {
    return this.changes.referenceStacks(run);
  }

  async changeOf(stacks: readonly string[]): Promise<PulledChange | null> {
    const pulled = await this.changes.changeOf(stacks);

    return pulled === null
      ? null
      : {
          hunks: pulled.hunks.map((each) => ({
            id: `${each.repository === null ? '' : `${each.repository}:`}${each.path}#${each.index}`,
            path: each.path,
            header: each.header,
            lines: each.lines,
          })),
          pushed: pulled.pushed,
        };
  }
}
