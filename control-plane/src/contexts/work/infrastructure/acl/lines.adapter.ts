import type { LineView } from '@lines/application/contracts/line-view.contract';
import type { LinesPort } from '@lines/application/ports/lines.port';
import type { WorkingCopyStoresPort } from '@runners/application/ports/working-copy-stores.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type {
  LineMapsPort,
  StationCandidate,
  StationCandidateRequest,
} from '@work/application/ports/line-maps.port';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { lineMapOf } from '@work/infrastructure/acl/line-map.translation';

const mapIn = (
  view: LineView,
  workspaces: ReadonlyMap<string, WorkingCopyRequirement>,
): LineMap =>
  lineMapOf(view, () => {
    const found = workspaces.get(view.workspaceId);

    if (!found) {
      throw new InconsistentStateError(
        'line',
        `names no working copy store, and workspace ${view.workspaceId} resolved none`,
      );
    }

    return found;
  });

export class LinesLineMaps implements LineMapsPort {
  constructor(
    private readonly lines: LinesPort,
    private readonly stores: WorkingCopyStoresPort,
  ) {}

  async find(id: LineId): Promise<LineMap | null> {
    const view = await this.lines.find(id);

    return view ? this.mapOf(view) : null;
  }

  async findByStation(stationId: StationId): Promise<LineMap | null> {
    const view = await this.lines.findByStation(stationId);

    return view ? this.mapOf(view) : null;
  }

  async ofTeam(teamId: TeamId): Promise<readonly LineMap[]> {
    return this.mapsOf(await this.lines.ofTeam(teamId));
  }

  async ofWorkspace(workspaceId: WorkspaceId): Promise<readonly LineMap[]> {
    return this.mapsOf(await this.lines.ofWorkspace(workspaceId));
  }

  async candidate(request: StationCandidateRequest): Promise<StationCandidate> {
    const preview = await this.lines.preview({
      lineId: request.lineId,
      stationKey: StationKey.of(request.stationKey),
      block: request.block,
      ...(request.repositories === undefined
        ? {}
        : { repositories: request.repositories }),
    });

    return preview.ok
      ? {
          ok: true,
          line: await this.mapOf(preview.line),
        }
      : { ok: false, problems: preview.problems };
  }

  private async mapOf(view: LineView): Promise<LineMap> {
    return mapIn(view, await this.workspacesOf([view]));
  }

  private async mapsOf(
    views: readonly LineView[],
  ): Promise<readonly LineMap[]> {
    const workspaces = await this.workspacesOf(views);

    return views.map((view) => mapIn(view, workspaces));
  }

  private async workspacesOf(
    views: readonly LineView[],
  ): Promise<ReadonlyMap<string, WorkingCopyRequirement>> {
    const unnamed = new Set(
      views
        .filter((view) => view.workingCopies === null)
        .map((view) => view.workspaceId),
    );

    return new Map(
      await Promise.all(
        [...unnamed].map(
          async (workspaceId) =>
            [
              workspaceId,
              await this.stores.ofWorkspace(WorkspaceId.of(workspaceId)),
            ] as const,
        ),
      ),
    );
  }
}
