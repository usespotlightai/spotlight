import { UnknownRunAttemptError } from '@change-review/domain/exceptions/unknown-run-attempt.error';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class RunAttempt {
  private readonly kind = 'run-attempt';

  private constructor(
    readonly runId: RunId,
    readonly number: number,
  ) {}

  /** An attempt the run made: `run.attempt` is its last one. */
  static of(
    run: { readonly id: RunId; readonly attempt: number },
    number: number,
  ): RunAttempt {
    if (!Number.isInteger(number) || number < 1 || number > run.attempt) {
      throw new UnknownRunAttemptError(run.id, number);
    }

    return new RunAttempt(run.id, number);
  }
}
