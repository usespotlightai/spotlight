import { ApplicationError } from '@shared-kernel/application/errors/application-error';

export class InvalidPageCursorError extends ApplicationError {
  readonly kind = 'invalid' as const;

  constructor() {
    super('Invalid page cursor.');
    this.name = 'InvalidPageCursorError';
  }
}
