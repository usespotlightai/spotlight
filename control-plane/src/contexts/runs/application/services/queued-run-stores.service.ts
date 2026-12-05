import type { WorkingCopyStoreSourcesPort } from '@runs/application/ports/working-copy-store-sources.port';
import type { Run } from '@runs/domain/aggregates/run.aggregate';
import { RunVersionConflictError } from '@runs/domain/exceptions/run-version-conflict.error';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

type Resolved = Map<string, Promise<WorkingCopyRequirement | null>>;

export class QueuedRunStores {
  constructor(
    private readonly runs: RunRepository,
    private readonly sources: WorkingCopyStoreSourcesPort,
  ) {}

  async lineChanged(workspaceId: WorkspaceId, lineId: LineId): Promise<void> {
    await this.moved(
      await this.runs.queuedFollowingStores(workspaceId, lineId),
    );
  }

  async workspaceChanged(workspaceId: WorkspaceId): Promise<void> {
    await this.moved(await this.runs.queuedFollowingStores(workspaceId, null));
  }

  async enqueued(run: Run): Promise<void> {
    await this.moved([run]);
  }

  private async moved(queued: readonly Run[]): Promise<void> {
    const resolved: Resolved = new Map();

    for (const run of queued.filter((each) => each.movesWithItsStore)) {
      const store = await this.storeOf(run, resolved);

      if (store) {
        await this.keptIn(run, store);
      }
    }
  }

  private storeOf(
    run: Run,
    resolved: Resolved,
  ): Promise<WorkingCopyRequirement | null> {
    const line = run.storeFollows === 'line' ? run.line : null;
    const key = line ? `line:${line.value}` : 'workspace';
    const resolving =
      resolved.get(key) ??
      (line
        ? this.sources.ofLine(line)
        : this.sources.ofWorkspace(run.workspaceId));

    resolved.set(key, resolving);

    return resolving;
  }

  private async keptIn(
    run: Run,
    store: WorkingCopyRequirement,
    retrying = false,
  ): Promise<void> {
    const moved = run.keepingWorkingCopiesIn(store);

    if (moved === run) {
      return;
    }

    try {
      await this.runs.save(moved);
    } catch (error) {
      if (!(error instanceof RunVersionConflictError) || retrying) {
        throw error;
      }

      const current = await this.runs.findById(run.id);
      const now = current?.movesWithItsStore
        ? await this.storeOf(current, new Map())
        : null;

      if (current && now) {
        await this.keptIn(current, now, true);
      }
    }
  }
}
