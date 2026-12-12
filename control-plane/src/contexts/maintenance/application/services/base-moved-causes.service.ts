import type { PushesOnBasePort } from '@maintenance/application/ports/pushes-on-base.port';
import type {
  CorrectedTask,
  WorkPort,
} from '@maintenance/application/ports/work.port';
import {
  type OutsideCause,
  outsideCauseOf,
} from '@maintenance/domain/services/outside-cause';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

// What commit order said of a send-back: its cause, or none, once read; unknown when GitHub's activity does not reach the run's pushes; unpermitted when GitHub refuses Spotlight the repository.
export type CauseRead =
  | { readonly kind: 'read'; readonly cause: OutsideCause | null }
  | { readonly kind: 'unknown' }
  | { readonly kind: 'unpermitted' };

const UNPERMITTED: ReadonlySet<number> = new Set([401, 403]);

// Whether a send-back at `at` of the run's work comes of its base moving after the run started, by commit order. A failure GitHub may recover from is thrown, to be read again.
export class BaseMovedCauses {
  constructor(
    private readonly work: Pick<WorkPort, 'producingRuns'>,
    private readonly pushes: PushesOnBasePort,
  ) {}

  async of(task: CorrectedTask, runId: RunId, at: Date): Promise<CauseRead> {
    if (task.pullRequests.length === 0) {
      return { kind: 'read', cause: null };
    }

    const run = (await this.work.producingRuns(task.id)).find((each) =>
      each.runId.equals(runId),
    );
    // Only heads the run moved: one it left as it found it was pushed before it started.
    const heads =
      run?.heads
        .filter((each) => each.ended !== each.started)
        .map((each) => each.ended) ?? [];

    try {
      const pushes = await this.pushes.of(
        task.workspaceId,
        task.pullRequests.map((each) => each.url),
        heads,
        at,
        run?.orderedAt ?? null,
      );

      return pushes === null
        ? { kind: 'unknown' }
        : { kind: 'read', cause: outsideCauseOf(heads, pushes) };
    } catch (error) {
      if (!(error instanceof UpstreamError) || error.retryable) {
        throw error;
      }

      // A pull request or commit GitHub no longer has leaves the send-back the run's.
      return error.status !== null && UNPERMITTED.has(error.status)
        ? { kind: 'unpermitted' }
        : { kind: 'read', cause: null };
    }
  }
}
