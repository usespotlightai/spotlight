import { ApplicationError } from '@shared-kernel/application/errors/application-error';

/** A delivery whose body is not what its content type says. */
export class DeliveryUnreadableError extends ApplicationError {
  readonly kind = 'invalid' as const;

  constructor(reason: string) {
    super(reason);
    this.name = 'DeliveryUnreadableError';
  }
}
