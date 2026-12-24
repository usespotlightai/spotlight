import { Happening } from '@shared-kernel/domain/value-objects/happening.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { byTheLine, type Mover } from '@work/domain/value-objects/note-move.vo';

// Stored with a deferred move, as the line's rule for it is written.
const CLOSED_UNMERGED = Happening.of('github.pull_request.closed-unmerged');

export class DeferredMove {
  private constructor(
    readonly to: StationId,
    // What the line's move says when it is made: the summary and the happening it answers, when a happening deferred it (R11-P3-49).
    readonly why: string | null,
    readonly happening: Happening | null,
  ) {}

  static moveTo(
    to: StationId,
    why: string | null = null,
    happening: Happening | null = null,
  ): DeferredMove {
    return new DeferredMove(to, why, happening);
  }

  // Whether a pull request that closed without a merge deferred it. It then says nothing once the task has another open, or the same one again.
  get lapsesWithOpenPullRequest(): boolean {
    return this.happening?.equals(CLOSED_UNMERGED) ?? false;
  }

  // The line makes a deferred move, for the happening that deferred it.
  get mover(): Mover {
    return byTheLine(this.why, this.happening);
  }

  equals(other: DeferredMove): boolean {
    return (
      this.to.equals(other.to) &&
      this.why === other.why &&
      (this.happening?.value ?? null) === (other.happening?.value ?? null)
    );
  }
}
