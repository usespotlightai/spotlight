import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

interface RefusalFields {
  readonly teamId: TeamId;
  readonly workspaceId: WorkspaceId;
  readonly repositories: readonly Repository[];
  readonly since: Date | null;
  readonly version: number;
}

// What a reading changed for the team: GitHub refuses a repository it did not refuse before, none any more, none before or now, or the same or fewer.
export type RefusalChange =
  | 'newly-refused'
  | 'none-left'
  | 'none-known'
  | 'nothing-new';

// The repositories GitHub refuses Spotlight for a team, from the first refusal until each was read again.
export class RepositoryRefusals {
  private constructor(private readonly s: RefusalFields) {}

  static none(input: {
    readonly teamId: TeamId;
    readonly workspaceId: WorkspaceId;
  }): RepositoryRefusals {
    return new RepositoryRefusals({
      ...input,
      repositories: [],
      since: null,
      version: 0,
    });
  }

  static rehydrate(fields: RefusalFields): RepositoryRefusals {
    if (fields.repositories.length > 0 !== (fields.since !== null)) {
      throw new InconsistentStateError(
        'repository refusals',
        'names repositories exactly while GitHub refuses some',
      );
    }

    if (
      fields.repositories.some((each, index) =>
        fields.repositories
          .slice(0, index)
          .some((earlier) => earlier.equals(each)),
      )
    ) {
      throw new InconsistentStateError(
        'repository refusals',
        'names the same repository twice',
      );
    }

    return new RepositoryRefusals(fields);
  }

  get teamId(): TeamId {
    return this.s.teamId;
  }

  get workspaceId(): WorkspaceId {
    return this.s.workspaceId;
  }

  get repositories(): readonly Repository[] {
    return this.s.repositories;
  }

  // When GitHub refused the first of them. Null while it refuses none.
  get since(): Date | null {
    return this.s.since;
  }

  get version(): number {
    return this.s.version;
  }

  changeFrom(before: RepositoryRefusals): RefusalChange {
    if (this.s.repositories.length === 0) {
      return before.repositories.length === 0 ? 'none-known' : 'none-left';
    }

    return this.s.repositories.every((each) =>
      before.repositories.some((one) => one.equals(each)),
    )
      ? 'nothing-new'
      : 'newly-refused';
  }

  // What GitHub answered in one reading. It says nothing of the other repositories.
  answered(input: {
    readonly read: readonly Repository[];
    readonly refused: readonly Repository[];
    readonly at: Date;
  }): RepositoryRefusals {
    const left = this.s.repositories.filter(
      (each) => !input.read.some((one) => one.equals(each)),
    );
    const repositories = input.refused.reduce<readonly Repository[]>(
      (all, each) =>
        all.some((one) => one.equals(each)) ? all : [...all, each],
      left,
    );

    if (
      repositories.length === this.s.repositories.length &&
      repositories.every((each) =>
        this.s.repositories.some((one) => one.equals(each)),
      )
    ) {
      return this;
    }

    return new RepositoryRefusals({
      ...this.s,
      repositories,
      since: repositories.length === 0 ? null : (this.s.since ?? input.at),
    });
  }
}
