import { ApplicationError } from '@shared-kernel/application/errors/application-error';
import { startOf } from '@shared-kernel/domain/cut';

export class ExpressionError extends ApplicationError {
  readonly kind = 'invalid' as const;

  constructor(source: string, reason: string) {
    super(`${source}: ${reason}`);
    this.name = 'ExpressionError';
  }
}

/** What came is larger than an expression may read. */
export class TooLargeToReadError extends ExpressionError {
  constructor(what: string, reason: string) {
    super(what, reason);
    this.name = 'TooLargeToReadError';
  }
}

/** What came has a name that no expression can read. */
export class ReservedNameError extends ExpressionError {
  constructor(what: string, name: string) {
    super(what, `has the name ${name}, which no expression can read`);
    this.name = 'ReservedNameError';
  }
}

export class ExpressionFailedError extends ApplicationError {
  readonly kind = 'invalid' as const;

  constructor(
    readonly location: string | null,
    readonly source: string,
    readonly reason: string,
  ) {
    super(`${location ?? source}: ${reason}`);
    this.name = 'ExpressionFailedError';
  }
}

/** An expression that has no answer because of its size, its time or what it cannot read, not because of what it says. */
export class ExpressionStoppedError extends Error {
  private constructor(
    readonly code: 'took_too_long' | 'too_large' | 'unreadable',
    message: string,
  ) {
    super(message);
    this.name = 'ExpressionStoppedError';
  }

  static tookTooLong(remembered = false): ExpressionStoppedError {
    return new ExpressionStoppedError(
      'took_too_long',
      remembered
        ? 'took too long, with less time than usual because it was stopped in the last ten minutes'
        : 'took too long',
    );
  }

  static unreadable(reason: string): ExpressionStoppedError {
    return new ExpressionStoppedError('unreadable', reason);
  }

  static tooLarge(reason: string): ExpressionStoppedError {
    return new ExpressionStoppedError('too_large', reason);
  }
}

// A message can repeat a text that the expression read.
const LONGEST_LINE = 500;

export const firstLine = (error: unknown, otherwise: string): string =>
  error instanceof Error
    ? (startOf(error.message, LONGEST_LINE).split('\n')[0] ?? otherwise)
    : otherwise;
