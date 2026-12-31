import type { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import { AlikeMemoriesError } from '@memory/domain/exceptions/alike-memories.error';
import { MemoryAlreadyBeingForgottenError } from '@memory/domain/exceptions/memory-already-being-forgotten.error';
import { MemoryAwaitsDecisionError } from '@memory/domain/exceptions/memory-awaits-decision.error';
import {
  type MeaningfulWords,
  Resemblance,
} from '@memory/domain/services/resemblance';
import type { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import type { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import type { StandingMemory } from '@memory/domain/value-objects/standing-memory.vo';

export interface Worded<T> {
  readonly said: T;
  readonly words: MeaningfulWords;
}

interface Scoped {
  readonly scope: MemoryScope;
}

const near = (one: Worded<Scoped>, other: Worded<Scoped>): boolean =>
  one.said.scope.overlaps(other.said.scope);

/** Whether what an agent learned is new to the team. */
export const LessonNovelty = {
  alike<T extends Scoped>(
    learned: Worded<Scoped>,
    known: readonly Worded<T>[],
  ): readonly T[] {
    return known
      .filter(
        (each) =>
          near(learned, each) && Resemblance.alike(learned.words, each.words),
      )
      .map(({ said }) => said);
  },

  assertNamesAlike(
    learned: Worded<MemoryProposal>,
    standing: readonly Worded<StandingMemory>[],
    named: readonly MemoryKey[],
  ): void {
    const unnamed = LessonNovelty.alike(learned, standing).filter(
      ({ key }) => !named.some((each) => each.equals(key)),
    );

    if (unnamed.length > 0) {
      throw new AlikeMemoriesError(unnamed);
    }
  },

  assertNotProposed(
    lesson: readonly Worded<MemoryProposal>[],
    pending: readonly Worded<MemoryProposal>[],
  ): void {
    const remembers = lesson.filter(({ said }) => !said.forgets);

    if (
      remembers.some((each) =>
        pending.some(
          (other) =>
            !other.said.forgets &&
            near(each, other) &&
            Resemblance.inTheSameWords(each.words, other.words),
        ),
      )
    ) {
      throw new MemoryAwaitsDecisionError();
    }

    const forgotten = lesson
      .flatMap(({ said }) => said.forgets?.key ?? [])
      .find((key) => pending.some(({ said }) => said.forgets?.key.equals(key)));

    if (forgotten) {
      throw remembers.length > 0
        ? new MemoryAlreadyBeingForgottenError(forgotten)
        : new MemoryAwaitsDecisionError();
    }
  },
};
