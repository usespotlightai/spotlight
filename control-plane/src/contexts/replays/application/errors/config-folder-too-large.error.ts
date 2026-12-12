import { ApplicationError } from '@shared-kernel/application/errors/application-error';

export class ConfigFolderTooLargeError extends ApplicationError {
  readonly kind = 'invalid' as const;

  constructor(reason: string) {
    super(reason);
    this.name = 'ConfigFolderTooLargeError';
  }
}
