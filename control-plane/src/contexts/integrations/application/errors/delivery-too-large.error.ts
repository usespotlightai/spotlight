import { ApplicationError } from '@shared-kernel/application/errors/application-error';

/** A delivery that is too large to say whether it is signed. */
export class DeliveryTooLargeError extends ApplicationError {
  readonly kind = 'invalid' as const;

  constructor(reason: string) {
    super(reason);
    this.name = 'DeliveryTooLargeError';
  }
}
