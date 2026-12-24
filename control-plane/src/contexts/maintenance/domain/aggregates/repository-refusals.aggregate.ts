import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

interface RefusalFields {
  readonly teamId: TeamId;
  readonly workspaceId: WorkspaceId;
  readonly repositories: readonly Repository[];
  readonly changedAt: Date | null;
  readonly version: number;
}

// What a reading changed for the team: GitHub refuses a repository it did not refuse before, none any more, none before or now, or the same or fewer.
export type RefusalChange =
  | { readonly kind: 'newly-refused' | 'none-left'; readonly at: Date }
  | { readonly kind: 'none-known' | 'nothing-new' };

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
      changedAt: null,
      version: 0,
    });
  }

  static rehydrate(fields: RefusalFields): RepositoryRefusals {
    if (fields.repositories.length > 0 && fields.changedAt === null) {
      throw new InconsistentStateError(
        'repository refusals',
        'names repositories without the time GitHub refused one',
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

  // When the repositories last changed. Null while GitHub never refused one.
  get changedAt(): Date | null {
    return this.s.changedAt;
  }

  get version(): number {
    return this.s.version;
  }

  changeFrom(before: RepositoryRefusals): RefusalChange {
    const { repositories, changedAt } = this.s;

    if (
      changedAt === null ||
      (repositories.length === 0 && before.repositories.length === 0)
    ) {
      return { kind: 'none-known' };
    }

    if (repositories.length === 0) {
      return { kind: 'none-left', at: changedAt };
    }

    return repositories.every((each) =>
      before.repositories.some((one) => one.equals(each)),
    )
      ? { kind: 'nothing-new' }
      : { kind: 'newly-refused', at: changedAt };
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
      changedAt: this.after(input.at),
    });
  }

  // Each change comes after the last, also when the clock of another process ran ahead: the notice of a refusal is raised again only by a later one than the end it was resolved with.
  private after(at: Date): Date {
    const { changedAt } = this.s;

    return changedAt === null || at.getTime() > changedAt.getTime()
      ? at
      : new Date(changedAt.getTime() + 1);
  }
}
