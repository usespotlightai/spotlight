import { ApplicationError } from '@shared-kernel/application/errors/application-error';

export class RepositoryFolderTooLargeError extends ApplicationError {
  readonly kind = 'invalid' as const;

  constructor(directory: string, count: number, limit: number) {
    super(
      `${directory || 'The repository root'} holds ${count} files, more than the ${limit} Spotlight reads at once.`,
    );
    this.name = 'RepositoryFolderTooLargeError';
  }
}
