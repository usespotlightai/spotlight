import type { RunFailureCode } from '@shared-kernel/domain/value-objects/run-failure-code';

export class RunResult {
  private constructor(
    readonly exitCode: number,
    readonly failure: { readonly code: RunFailureCode } | null,
    readonly message: string | null,
    readonly stopped: boolean,
    // The run could not fetch because GitHub sent Spotlight no answer, as runs said.
    readonly githubUnanswered: boolean,
  ) {}

  static of(input: {
    exitCode: number;
    failure: RunFailureCode | null;
    message: string | null;
    stopped: boolean;
    githubUnanswered?: boolean;
  }): RunResult {
    return new RunResult(
      input.exitCode,
      input.failure === null ? null : { code: input.failure },
      input.message,
      input.stopped,
      input.githubUnanswered ?? false,
    );
  }

  get failed(): boolean {
    return this.failure !== null;
  }

  get refused(): boolean {
    return this.failure?.code === 'refused';
  }

  get handsOver(): boolean {
    return !this.failed && !this.stopped;
  }
}
