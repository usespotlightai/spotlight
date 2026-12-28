import { ApplicationError } from '@shared-kernel/application/errors/application-error';

/** A delivery with a JWT that the service signed, but that never ends. */
export class DeliveryTokenWithoutEndError extends ApplicationError {
  readonly kind = 'invalid' as const;

  constructor() {
    super(
      'The JWT has no exp with a number of seconds. Spotlight takes only a JWT that says when it ends. Anyone who has read one without an end could send it again for as long as its key is published.',
    );
    this.name = 'DeliveryTokenWithoutEndError';
  }
}
