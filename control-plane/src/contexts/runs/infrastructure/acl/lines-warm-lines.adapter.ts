import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { LineView } from '@lines/application/contracts/line-view.contract';
import type { LinesPort } from '@lines/application/ports/lines.port';
import type { WorkingCopyStoresPort } from '@runners/application/ports/working-copy-stores.port';
import { checkoutPathOf } from '@runs/application/contracts/run-spec.contract';
import type { WarmLinesPort } from '@runs/application/ports/warm-lines.port';
import type { WarmLine } from '@runs/domain/value-objects/warm-line.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import type { TeamAddress } from '@shared-kernel/domain/value-objects/team-address.vo';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const warmLineOf = (
  view: LineView,
  workspace: () => WorkingCopyRequirement,
): WarmLine => ({
  id: LineId.of(view.id),
  workspaceId: WorkspaceId.of(view.workspaceId),
  checkouts: view.repositories.map((each) => {
    const repository = Repository.of(each.repository);

    return {
      path: checkoutPathOf(repository),
      setup: each.setup,
      repository,
    };
  }),
  placement: RunnerPlacement.of(view.runners)
    .in(view.image === null ? null : RunnerImage.of(view.image))
    .keeping(
      WorkingCopyRequirement.ofLine(
        view.workingCopies
          ? WorkingCopyStoreName.of(view.workingCopies.store)
          : null,
        workspace,
      ),
    ),
  warmSandboxes: view.warmSandboxes,
});

export class LinesWarmLines implements WarmLinesPort {
  constructor(
    private readonly lines: LinesPort,
    private readonly stores: WorkingCopyStoresPort,
    private readonly teams: TeamDirectoryPort,
  ) {}

  async at(
    workspaceId: WorkspaceId,
    address: TeamAddress,
  ): Promise<WarmLine | null> {
    const team = (await this.teams.inWorkspace(workspaceId)).find(
      (each) => each.key === address.teamKey,
    );
    const view = team
      ? (await this.lines.ofTeam(team.id)).find(
          (each) => each.key === address.key,
        )
      : undefined;

    if (!view) {
      return null;
    }

    const workspace = await this.stores.ofWorkspace(workspaceId);

    return warmLineOf(view, () => workspace);
  }

  async askingForWarmSandboxes(
    lineIds: readonly LineId[],
  ): Promise<readonly LineId[]> {
    return (await this.lines.stored(lineIds))
      .filter((each) => each.warmSandboxes > 0)
      .map((each) => each.id);
  }

  async keepingWarmSandboxes(): Promise<readonly WarmLine[]> {
    const views = await this.lines.keepingWarmSandboxes();
    const workspaces = new Map(
      await Promise.all(
        [
          ...new Set(
            views
              .filter((view) => view.workingCopies === null)
              .map((view) => view.workspaceId),
          ),
        ].map(
          async (workspaceId) =>
            [
              workspaceId,
              await this.stores.ofWorkspace(WorkspaceId.of(workspaceId)),
            ] as const,
        ),
      ),
    );

    return views.map((view) =>
      warmLineOf(view, () => {
        const found = workspaces.get(view.workspaceId);

        if (!found) {
          throw new InconsistentStateError(
            'line',
            `names no working copy store, and workspace ${view.workspaceId} resolved none`,
          );
        }

        return found;
      }),
    );
  }
}
