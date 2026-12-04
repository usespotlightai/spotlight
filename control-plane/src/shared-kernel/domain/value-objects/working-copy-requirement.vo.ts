import { InvalidRunnerPlacementError } from '@shared-kernel/domain/exceptions/invalid-runner-placement.error';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';

export const WORKING_COPY_REQUIREMENT_KINDS = [
  'any',
  'spotlight',
  'store',
] as const;

export type WorkingCopyRequirementKind =
  (typeof WORKING_COPY_REQUIREMENT_KINDS)[number];

export type WorkingCopyRequirementParts =
  | { readonly kind: 'any' }
  | { readonly kind: 'spotlight' }
  | { readonly kind: 'store'; readonly store: string };

type Place =
  | { readonly kind: 'any' }
  | { readonly kind: 'spotlight' }
  | { readonly kind: 'store'; readonly store: WorkingCopyStoreName };

export class WorkingCopyRequirement {
  private constructor(private readonly place: Place) {}

  static any(): WorkingCopyRequirement {
    return new WorkingCopyRequirement({ kind: 'any' });
  }

  static spotlight(): WorkingCopyRequirement {
    return new WorkingCopyRequirement({ kind: 'spotlight' });
  }

  static in(store: WorkingCopyStoreName): WorkingCopyRequirement {
    return new WorkingCopyRequirement({ kind: 'store', store });
  }

  static keptIn(store: WorkingCopyStoreName | null): WorkingCopyRequirement {
    return store
      ? WorkingCopyRequirement.in(store)
      : WorkingCopyRequirement.spotlight();
  }

  static namedBy(store: WorkingCopyStoreName | null): WorkingCopyRequirement {
    return store
      ? WorkingCopyRequirement.in(store)
      : WorkingCopyRequirement.any();
  }

  static ofLine(
    named: WorkingCopyStoreName | null,
    workspace: () => WorkingCopyRequirement,
  ): WorkingCopyRequirement {
    return named ? WorkingCopyRequirement.in(named) : workspace();
  }

  static ofWorkOnNoLine(
    keepsWorkingCopy: boolean,
    onNoLine: WorkingCopyRequirement,
  ): WorkingCopyRequirement {
    return keepsWorkingCopy ? onNoLine : WorkingCopyRequirement.any();
  }

  static parse(
    kind: WorkingCopyRequirementKind,
    store: string | null,
  ): WorkingCopyRequirement {
    if (kind === 'store') {
      if (store === null) {
        throw new InvalidRunnerPlacementError(
          'must name the store its working copies live in',
        );
      }

      return WorkingCopyRequirement.in(WorkingCopyStoreName.of(store));
    }

    if (store !== null) {
      throw new InvalidRunnerPlacementError(
        `names the store ${store}, but its working copies live ${kind === 'any' ? 'anywhere' : 'in Spotlight’s archives'}`,
      );
    }

    return kind === 'any'
      ? WorkingCopyRequirement.any()
      : WorkingCopyRequirement.spotlight();
  }

  static fromParts(parts: WorkingCopyRequirementParts): WorkingCopyRequirement {
    return WorkingCopyRequirement.parse(
      parts.kind,
      parts.kind === 'store' ? parts.store : null,
    );
  }

  get kind(): WorkingCopyRequirementKind {
    return this.place.kind;
  }

  get store(): WorkingCopyStoreName | null {
    return this.place.kind === 'store' ? this.place.store : null;
  }

  get isAny(): boolean {
    return this.place.kind === 'any';
  }

  toParts(): WorkingCopyRequirementParts {
    return this.place.kind === 'store'
      ? { kind: 'store', store: this.place.store.value }
      : { kind: this.place.kind };
  }

  isMetBy(keeps: WorkingCopyStoreName | null): boolean {
    switch (this.place.kind) {
      case 'any':
        return true;
      case 'spotlight':
        return keeps === null;
      case 'store':
        return this.place.store.equals(keeps);
    }
  }

  static agreed(
    requirements: readonly WorkingCopyRequirement[],
  ): WorkingCopyRequirement | null {
    return requirements.reduce<WorkingCopyRequirement | null>(
      (agreed, each) => {
        if (agreed === null || each.isAny) {
          return agreed;
        }

        return agreed.isAny || agreed.equals(each) ? each : null;
      },
      WorkingCopyRequirement.any(),
    );
  }

  describe(): string {
    switch (this.place.kind) {
      case 'any':
        return 'any store';
      case 'spotlight':
        return 'Spotlight’s archives';
      case 'store':
        return this.place.store.value;
    }
  }

  equals(other: WorkingCopyRequirement): boolean {
    return (
      this.kind === other.kind &&
      (this.store?.equals(other.store) ?? other.store === null)
    );
  }
}
