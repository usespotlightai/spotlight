import { ApplicationError } from '@shared-kernel/application/errors/application-error';

export class InstallationUnverifiableError extends ApplicationError {
  readonly kind = 'not-allowed' as const;

  constructor() {
    super(
      'GitHub couldn’t verify that you own this installation. Sign in again.',
    );
    this.name = 'InstallationUnverifiableError';
  }
}
