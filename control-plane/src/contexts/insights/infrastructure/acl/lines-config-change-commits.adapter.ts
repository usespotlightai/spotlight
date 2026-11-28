import type {
  ConfigChangeCommitsPort,
  ConfigChangeWindow,
} from '@insights/application/ports/config-change-commits.port';
import type { AppliedCommitsPort } from '@lines/application/ports/applied-commits.port';
import type { SourceCommit } from '@shared-kernel/domain/value-objects/source-commit.vo';

export class LinesConfigChangeCommits implements ConfigChangeCommitsPort {
  constructor(private readonly applied: AppliedCommitsPort) {}

  appliedWithin(window: ConfigChangeWindow): Promise<SourceCommit | null> {
    return this.applied.lastAppliedWithin(window);
  }
}
