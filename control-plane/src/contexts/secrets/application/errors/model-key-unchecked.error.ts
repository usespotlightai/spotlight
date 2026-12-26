import { ApplicationError } from '@shared-kernel/application/errors/application-error';

export class ModelKeyUncheckedError extends ApplicationError {
  readonly kind = 'upstream-error' as const;

  constructor(provider: string) {
    super(`${provider} did not answer, so try again.`);
    this.name = 'ModelKeyUncheckedError';
  }
}
