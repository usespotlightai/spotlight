import { InvalidAgentError } from '@agents/domain/exceptions/invalid-agent.error';
import type { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';

export const TASK_FILINGS = ['automatic', 'propose'] as const;

export type TaskFiling = (typeof TASK_FILINGS)[number];

const MAX_OPEN_LIMIT = 20;

/**
 * When an agent starts tasks by itself: on which lines, and how many may be open at once. On other lines, above that
 * number, or with `propose`, it proposes the task. It may name a line that the team does not have yet, or no longer.
 */
export class TaskPolicy {
  private readonly kind = 'task-policy';

  private constructor(
    readonly lines: readonly LineKey[],
    readonly file: TaskFiling,
    readonly maxOpen: number,
  ) {}

  static withDefaults({
    lines = [],
    file = 'automatic',
    maxOpen = 2,
  }: {
    readonly lines?: readonly LineKey[];
    readonly file?: string;
    readonly maxOpen?: number;
  }): TaskPolicy {
    const filing = TASK_FILINGS.find((each) => each === file);

    if (filing === undefined) {
      throw new InvalidAgentError(
        ['tasks', 'file'],
        `must be one of ${TASK_FILINGS.join(', ')}`,
      );
    }

    if (!Number.isInteger(maxOpen) || maxOpen < 1 || maxOpen > MAX_OPEN_LIMIT) {
      throw new InvalidAgentError(
        ['tasks', 'maxOpen'],
        `must be a whole number from 1 to ${MAX_OPEN_LIMIT}`,
      );
    }

    return new TaskPolicy([...lines], filing, maxOpen);
  }

  on(lines: readonly LineKey[]): TaskPolicy {
    return new TaskPolicy([...lines], this.file, this.maxOpen);
  }

  equals(other: TaskPolicy): boolean {
    return (
      other instanceof TaskPolicy &&
      this.file === other.file &&
      this.maxOpen === other.maxOpen &&
      this.lines.length === other.lines.length &&
      this.lines.every((each, at) => other.lines[at]?.equals(each) ?? false)
    );
  }
}
