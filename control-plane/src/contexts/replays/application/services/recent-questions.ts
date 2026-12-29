import type { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import type { ReferenceQuestion } from '@replays/domain/value-objects/reference-question';

// Long enough for a sweep that asks one station for a search for each of its patterns.
const REMEMBERED_FOR_MS = 10 * 60 * 1000;

interface Answer {
  readonly question: ReferenceQuestion;
  readonly readAt: Date;
}

const keyOf = ({ run, stacks }: AcceptedReference): string =>
  JSON.stringify([run.value, ...stacks]);

/**
 * What the judge was found to ask of replays compared with a reference, in the last ten minutes. The accepted run has
 * ended, so this changes only when a late entry reaches its journal or its work is deleted. Kept in memory, by each
 * process for itself: after a restart, or on another instance, the runs are read again.
 */
export class RecentQuestions {
  readonly #answers = new Map<string, Answer>();

  // The answer read at or after the time, if any is still kept.
  since(reference: AcceptedReference, time: Date): ReferenceQuestion | null {
    const answer = this.#answers.get(keyOf(reference));

    return answer && answer.readAt >= time ? answer.question : null;
  }

  recent(reference: AcceptedReference, now: Date): ReferenceQuestion | null {
    return this.since(
      reference,
      new Date(now.getTime() - REMEMBERED_FOR_MS + 1),
    );
  }

  // What a reading that began at the time found; null, where the reference gives the judge nothing, forgets an earlier answer.
  note(
    reference: AcceptedReference,
    question: ReferenceQuestion | null,
    readAt: Date,
  ): void {
    if (question === null) {
      this.#answers.delete(keyOf(reference));
    } else {
      this.#answers.set(keyOf(reference), { question, readAt });
    }
  }

  forgetOld(now: Date): void {
    for (const [key, { readAt }] of this.#answers) {
      if (now.getTime() - readAt.getTime() >= REMEMBERED_FOR_MS) {
        this.#answers.delete(key);
      }
    }
  }
}
