import type { HarnessModelsPort } from '@replays/application/ports/harness-models.port';
import type { RunnerReaderPort } from '@runners/application/ports/runner-reader.port';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class HarnessModels implements HarnessModelsPort {
  constructor(
    private readonly runners: Pick<RunnerReaderPort, 'supportedModels'>,
  ) {}

  async of(
    workspaceId: WorkspaceId,
    harness: string,
  ): Promise<readonly string[]> {
    return (await this.runners.supportedModels(workspaceId)).get(harness) ?? [];
  }
}
