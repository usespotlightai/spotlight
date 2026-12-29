import type { HarnessesPort } from '@agents/application/ports/harnesses.port';
import type { RunnerReaderPort } from '@runners/application/ports/runner-reader.port';
import type { RunnerReadinessPort } from '@runners/application/ports/runner-readiness.port';
import type { HarnessLaunchPort } from '@runs/application/ports/harness-launch.port';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class Harnesses implements HarnessesPort {
  constructor(
    private readonly launch: HarnessLaunchPort,
    private readonly runners: RunnerReaderPort,
    private readonly readiness: RunnerReadinessPort,
  ) {}

  known(): readonly HarnessId[] {
    return this.launch.catalogue().map((each) => HarnessId.of(each.id));
  }

  async usableIn(workspaceId: WorkspaceId): Promise<readonly HarnessId[]> {
    const reported = await this.runners.supportedModels(workspaceId);
    const usable = this.known().filter((each) => reported.has(each.value));
    const first = this.launch.defaultHarness();

    // A runner that Spotlight starts itself has the default harness, and reports it only once it runs.
    const hasDefault =
      usable.some((each) => each.equals(first)) ||
      (await this.readiness.hasPlatformRunners(workspaceId)) ||
      (usable.length === 0 && (await this.readiness.readyToRun(workspaceId)));

    return hasDefault
      ? [first, ...usable.filter((each) => !each.equals(first))]
      : usable;
  }
}
