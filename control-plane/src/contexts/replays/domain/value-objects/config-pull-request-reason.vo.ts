import {
  type ConfigPullRequestError,
  SOURCE_BLOCKED_ERRORS,
} from '@replays/domain/value-objects/config-pull-request-state';
import { startOf } from '@shared-kernel/domain/cut';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';

const LONGEST_MESSAGE = 2_000;

export type WantedValue =
  | string
  | number
  | boolean
  | null
  | readonly WantedValue[];

export class ConfigPullRequestReason {
  private constructor(
    readonly code: ConfigPullRequestError,
    readonly message: string,
    readonly attribute: string | null,
    readonly expression: string | null,
    readonly wanted: WantedValue | null,
  ) {}

  static of(input: {
    code: ConfigPullRequestError;
    message: string;
    attribute?: string | null;
    expression?: string | null;
    wanted?: WantedValue | null;
  }): ConfigPullRequestReason {
    const message = input.message.trim();

    if (message.length === 0) {
      throw new InconsistentStateError(
        'config pull request',
        'failed without saying why',
      );
    }

    return new ConfigPullRequestReason(
      input.code,
      startOf(message, LONGEST_MESSAGE),
      input.attribute ?? null,
      input.expression ?? null,
      input.wanted ?? null,
    );
  }

  // The file in the repository stops the edit, so a change to the file may let it through.
  get waitsForSource(): boolean {
    return (
      SOURCE_BLOCKED_ERRORS as readonly ConfigPullRequestError[]
    ).includes(this.code);
  }

  static noSource(lineKey: string): ConfigPullRequestReason {
    return ConfigPullRequestReason.of({
      code: 'no-source',
      message: `Line ${lineKey} has no Terraform source. Please add a source block with repository and path to spotlight_line.`,
    });
  }
}
