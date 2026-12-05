import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { InvalidTaskTransitionError } from '@work/domain/exceptions/invalid-task-transition.error';

// What the agent suggested to the person with its handover, as `--suggest done`, and its note.
export interface TurnSuggestion {
  readonly word: string;
  readonly note: string;
}

export class AwaitedTurn {
  private constructor(
    readonly runId: RunId,
    readonly attempt: number,
    readonly suggestion: TurnSuggestion | null,
  ) {}

  static of(
    runId: RunId,
    attempt: number,
    suggestion: TurnSuggestion | null = null,
  ): AwaitedTurn {
    if (!Number.isInteger(attempt) || attempt < 1) {
      throw new InvalidTaskTransitionError(
        `Run ${runId.value} has no attempt ${attempt} to await.`,
      );
    }

    return new AwaitedTurn(runId, attempt, suggestion);
  }

  equals(other: AwaitedTurn): boolean {
    return this.runId.equals(other.runId) && this.attempt === other.attempt;
  }
}
