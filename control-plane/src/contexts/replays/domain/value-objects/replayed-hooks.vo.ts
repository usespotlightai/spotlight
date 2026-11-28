import { InvalidCandidateError } from '@replays/domain/exceptions/invalid-candidate.error';
import type { PlannedHookDocument } from '@replays/domain/value-objects/planned-hook-document.vo';

export interface ReplayedHook {
  readonly key: string;
  readonly definition: PlannedHookDocument | null;
  readonly removed: boolean;
}

export class ReplayedHooks {
  private constructor(readonly hooks: readonly ReplayedHook[]) {}

  static none(): ReplayedHooks {
    return new ReplayedHooks([]);
  }

  static of(hooks: readonly ReplayedHook[]): ReplayedHooks {
    const keys = new Set(hooks.map((each) => each.key));

    if (keys.size !== hooks.length) {
      throw new InvalidCandidateError('must replay each planned hook once');
    }
    if (hooks.some((each) => each.removed && each.definition !== null)) {
      throw new InvalidCandidateError(
        'must either remove a planned hook or replay its definition',
      );
    }

    return new ReplayedHooks(
      [...hooks]
        .sort((one, other) => (one.key < other.key ? -1 : 1))
        .map(({ key, definition, removed }) => ({ key, definition, removed })),
    );
  }

  get isEmpty(): boolean {
    return this.hooks.length === 0;
  }
}
