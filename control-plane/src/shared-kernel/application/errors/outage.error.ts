import { ApplicationError } from '@shared-kernel/application/errors/application-error';

/** Something that all work needs cannot be reached, so no piece of work is at fault. */
export class OutageError extends ApplicationError {
  readonly kind = 'upstream-error' as const;

  constructor(
    message: string,
    readonly cause: unknown,
  ) {
    super(message);
    this.name = 'OutageError';
  }
}
