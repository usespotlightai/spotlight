import { Inject, Injectable } from '@nestjs/common';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';

// How long one answer serves every connection of the same person to the same thing.
export const SHARED_FOR_MS = 15_000;

const ANSWER_WITHIN_MS = 10_000;

// An outage is no refusal, but a connection does not outlive the question for longer than this.
export const KEPT_UNANSWERED_MS = 5 * 60_000;

// Failures with less time between them are one outage, which is worth a warning now and then.
const SAME_OUTAGE_MS = 2 * 60_000;
const WARNED_AGAIN_MS = 60 * 60_000;

export type Refusal = 'signed-out' | 'refused' | 'unanswered';

export interface AccessQuestion {
  // Names the person and what they ask for: two questions with one key have one answer.
  readonly key: string;
  readonly otherwise: Exclude<Refusal, 'unanswered'>;

  ask(): Promise<boolean>;
}

interface Asked {
  readonly at: number;
  readonly answer: Promise<boolean>;
}

const answeredInTime = async (answer: Promise<boolean>): Promise<boolean> => {
  let waiting: ReturnType<typeof setTimeout> | undefined;

  try {
    return await Promise.race([
      answer,
      new Promise<never>((_resolve, reject) => {
        waiting = setTimeout(
          () => reject(new Error('Nobody answered in time')),
          ANSWER_WITHIN_MS,
        );
      }),
    ]);
  } finally {
    clearTimeout(waiting);
  }
};

// Asks again, for as long as a connection is open, what was asked when it opened.
export interface AccessRecheck {
  // Why the connection has to close now, or null while it may stay.
  refusal(): Promise<Refusal | null>;

  // Whether the last check had an answer: a connection may also stay for a while without one.
  readonly confirmed: boolean;
}

class WhileOpen implements AccessRecheck {
  #answeredAt = Date.now();
  #confirmed = false;

  constructor(
    private readonly questions: readonly AccessQuestion[],
    private readonly rechecks: AccessRechecks,
  ) {}

  get confirmed(): boolean {
    return this.#confirmed;
  }

  async refusal(): Promise<Refusal | null> {
    try {
      const refusal = await this.rechecks.shared(this.questions);
      this.#answeredAt = Date.now();
      this.#confirmed = true;

      return refusal;
    } catch (error) {
      this.#confirmed = false;
      this.rechecks.unanswered(error);

      return Date.now() - this.#answeredAt >= KEPT_UNANSWERED_MS
        ? 'unanswered'
        : null;
    }
  }
}

// One for the whole server, so that connections of every kind share an answer about the same session.
@Injectable()
export class AccessRechecks {
  // The oldest first.
  readonly #asked = new Map<string, Asked>();
  #failedAt = -Infinity;
  #warnedAt = -Infinity;

  constructor(@Inject(LOGGER) private readonly logger: LoggerPort) {}

  // For a connection that opens: every question is asked now, and no answer is an error.
  first(questions: readonly AccessQuestion[]): Promise<Refusal | null> {
    return this.answered(questions, (question) => this.asked(question));
  }

  shared(questions: readonly AccessQuestion[]): Promise<Refusal | null> {
    return this.answered(questions, (question) => {
      const known = this.#asked.get(question.key);

      return known && Date.now() - known.at < SHARED_FOR_MS
        ? known.answer
        : this.asked(question);
    });
  }

  whileOpen(questions: readonly AccessQuestion[]): AccessRecheck {
    return new WhileOpen(questions, this);
  }

  unanswered(error: unknown): void {
    const now = Date.now();

    if (
      now - this.#failedAt >= SAME_OUTAGE_MS ||
      now - this.#warnedAt >= WARNED_AGAIN_MS
    ) {
      this.#warnedAt = now;
      this.logger.warn(
        { error },
        'Could not check again whether open connections may stay',
      );
    }
    this.#failedAt = now;
  }

  // One no is enough. Without one, a question nobody answered leaves it open.
  private async answered(
    questions: readonly AccessQuestion[],
    answerTo: (question: AccessQuestion) => Promise<boolean>,
  ): Promise<Refusal | null> {
    const answers = await Promise.allSettled(
      questions.map(async (question) =>
        (await answeredInTime(answerTo(question))) ? null : question.otherwise,
      ),
    );

    for (const answer of answers) {
      if (answer.status === 'fulfilled' && answer.value !== null) {
        return answer.value;
      }
    }

    for (const answer of answers) {
      if (answer.status === 'rejected') {
        throw answer.reason;
      }
    }

    return null;
  }

  private asked(question: AccessQuestion): Promise<boolean> {
    const now = Date.now();

    for (const [key, { at }] of this.#asked) {
      if (now - at < SHARED_FOR_MS) {
        break;
      }
      this.#asked.delete(key);
    }

    const answer = question.ask();
    this.#asked.delete(question.key);
    this.#asked.set(question.key, { at: now, answer });
    // A failure is not an answer, so the next one asks again.
    answer.catch(() => {
      if (this.#asked.get(question.key)?.answer === answer) {
        this.#asked.delete(question.key);
      }
    });

    return answer;
  }
}
