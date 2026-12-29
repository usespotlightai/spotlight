import { ApplicationError } from '@shared-kernel/application/errors/application-error';

export class RepositoryUnreachableError extends ApplicationError {
  readonly kind = 'invalid' as const;

  constructor(repository: string) {
    super(
      `The GitHub App can’t access ${repository}. Check the repository name or install the app on that repository.`,
    );
    this.name = 'RepositoryUnreachableError';
  }
}
