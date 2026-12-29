import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { RunFailureCode } from '@shared-kernel/domain/value-objects/run-failure-code';
import { InvalidTaskFailureError } from '@work/domain/exceptions/invalid-task-failure.error';

const RUN = 'run';
const HOOK = 'hook:';

export type TaskFailureSource = typeof RUN | `${typeof HOOK}${string}`;

const blank = (text: string): boolean => text.trim().length === 0;

const UNFINISHED: readonly string[] = [
  'runner-lost',
  'timed-out',
] satisfies readonly RunFailureCode[];

const kindOf = (source: string, code: string): string =>
  source === RUN && UNFINISHED.includes(code) ? 'unfinished' : code;

const isSource = (source: string): source is TaskFailureSource =>
  source === RUN ||
  (source.startsWith(HOOK) && !blank(source.slice(HOOK.length)));

interface Raised {
  readonly source: string;
  readonly code: string;
}

export const isSameFailure = (one: Raised, other: Raised): boolean =>
  one.source === other.source &&
  kindOf(one.source, one.code) === kindOf(other.source, other.code);

export const isOfAHook = ({ source }: Raised): boolean =>
  source.startsWith(HOOK);

export class TaskFailure {
  private constructor(
    readonly source: TaskFailureSource,
    readonly code: string,
    readonly occurrences: number,
  ) {}

  static fromRun(code: RunFailureCode): TaskFailure {
    return TaskFailure.raised(RUN, code);
  }

  static fromHook(hook: string, code: string): TaskFailure {
    if (blank(hook)) {
      throw new InvalidTaskFailureError('from a hook must name the hook');
    }

    return TaskFailure.raised(`${HOOK}${hook.trim()}`, code);
  }

  private static raised(source: TaskFailureSource, code: string): TaskFailure {
    if (blank(code)) {
      throw new InvalidTaskFailureError('must say what went wrong');
    }

    return new TaskFailure(source, code, 1);
  }

  /** The hook that reported it. Null where a run failed. */
  get hook(): string | null {
    return isOfAHook(this) ? this.source.slice(HOOK.length) : null;
  }

  static rehydrate(input: {
    source: string;
    code: string;
    occurrences: number;
  }): TaskFailure {
    if (!isSource(input.source) || blank(input.code)) {
      throw new InconsistentStateError(
        'task failure',
        'says nothing of where it came from or what it was',
      );
    }

    if (!Number.isInteger(input.occurrences) || input.occurrences < 1) {
      throw new InconsistentStateError(
        'task failure',
        `happened an impossible number of times (${input.occurrences})`,
      );
    }

    return new TaskFailure(input.source, input.code, input.occurrences);
  }

  sameAs(other: TaskFailure): boolean {
    return isSameFailure(this, other);
  }

  again(): TaskFailure {
    return new TaskFailure(this.source, this.code, this.occurrences + 1);
  }

  following(earlier: TaskFailure | null): TaskFailure {
    return earlier && this.sameAs(earlier)
      ? new TaskFailure(this.source, this.code, earlier.occurrences + 1)
      : this;
  }

  equals(other: TaskFailure): boolean {
    return (
      this.source === other.source &&
      this.code === other.code &&
      this.occurrences === other.occurrences
    );
  }
}
