import type { LinesPort } from '@lines/application/ports/lines.port';
import type { WorkingCopyStoresPort } from '@runners/application/ports/working-copy-stores.port';
import type { WorkingCopyStoreSourcesPort } from '@runs/application/ports/working-copy-store-sources.port';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class LinesWorkingCopyStoreSources implements WorkingCopyStoreSourcesPort {
  constructor(
    private readonly lines: LinesPort,
    private readonly stores: WorkingCopyStoresPort,
  ) {}

  async ofLine(lineId: LineId): Promise<WorkingCopyRequirement | null> {
    const view = await this.lines.find(lineId);

    if (!view) {
      return null;
    }

    const workspace = await this.stores.ofWorkspace(
      WorkspaceId.of(view.workspaceId),
    );

    return WorkingCopyRequirement.ofLine(
      view.workingCopies
        ? WorkingCopyStoreName.of(view.workingCopies.store)
        : null,
      () => workspace,
    );
  }

  ofWorkspace(workspaceId: WorkspaceId): Promise<WorkingCopyRequirement> {
    return this.stores.ofWorkspace(workspaceId);
  }
}
