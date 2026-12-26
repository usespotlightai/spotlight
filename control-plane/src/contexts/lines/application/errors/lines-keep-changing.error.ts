import { ApplicationError } from '@shared-kernel/application/errors/application-error';

/** Each time these lines were read, someone saved them before all their parts were there. A later read finds them whole. */
export class LinesKeepChangingError extends ApplicationError {
  readonly kind = 'unavailable' as const;

  constructor(readonly lineIds: readonly string[]) {
    super(
      `${lineIds.length === 1 ? 'Line' : 'Lines'} ${lineIds.join(', ')} kept changing while Spotlight read ${lineIds.length === 1 ? 'it' : 'them'}. Please try again.`,
    );
    this.name = 'LinesKeepChangingError';
  }
}
