import type { MemoryBody } from '@memory/domain/value-objects/memory-body';
import type { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import type { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import type { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import type { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import type { RunContext } from '@memory/domain/value-objects/run-context';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

/**
 * One revision of a memory file and the time it stood: from the apply that brought it in until the apply that
 * changed or removed its file, or open while it still stands.
 */
export class StandingMemory {
  private constructor(
    readonly revisionId: MemoryRevisionId,
    readonly workspaceId: WorkspaceId,
    readonly setId: MemorySetId,
    readonly key: MemoryKey,
    readonly scope: MemoryScope,
    readonly body: MemoryBody,
    readonly content: string,
    readonly digest: string,
    readonly stoodFrom: Date,
    readonly stoodUntil: Date | null,
  ) {}

  static of(input: {
    revisionId: MemoryRevisionId;
    workspaceId: WorkspaceId;
    setId: MemorySetId;
    key: MemoryKey;
    scope: MemoryScope;
    body: MemoryBody;
    content: string;
    digest: string;
    stoodFrom: Date;
    stoodUntil: Date | null;
  }): StandingMemory {
    if (
      input.stoodUntil !== null &&
      input.stoodUntil.getTime() < input.stoodFrom.getTime()
    ) {
      throw new InconsistentStateError(
        'memory revision',
        'stopped standing before it stood',
      );
    }

    return new StandingMemory(
      input.revisionId,
      input.workspaceId,
      input.setId,
      input.key,
      input.scope,
      input.body,
      input.content,
      input.digest,
      input.stoodFrom,
      input.stoodUntil,
    );
  }

  get standsNow(): boolean {
    return this.stoodUntil === null;
  }

  /** Whether it stood at that time, or stands now when there is none. */
  standsAt(asOf: Date | null): boolean {
    if (asOf === null) {
      return this.standsNow;
    }

    return (
      this.stoodFrom.getTime() <= asOf.getTime() &&
      (this.stoodUntil === null || this.stoodUntil.getTime() > asOf.getTime())
    );
  }

  isTeams(teamId: TeamId): boolean {
    return this.scope.teamId.equals(teamId);
  }

  appliesAt(runContext: RunContext, asOf: Date | null): boolean {
    return this.standsAt(asOf) && this.scope.appliesAt(runContext);
  }

  /** Laid out in a run's memory folder: it applies there, or it is about a repository the run checked out. */
  laidOutFor(runContext: RunContext, asOf: Date | null): boolean {
    const { repository } = this.scope;

    return (
      this.appliesAt(runContext, asOf) ||
      (this.isTeams(runContext.teamId) &&
        this.standsAt(asOf) &&
        repository !== null &&
        runContext.repositories.some((each) => each.equals(repository)))
    );
  }
}
