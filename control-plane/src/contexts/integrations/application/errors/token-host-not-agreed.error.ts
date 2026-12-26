import { ApplicationError } from '@shared-kernel/application/errors/application-error';

export class TokenHostNotAgreedError extends ApplicationError {
  readonly kind = 'not-allowed' as const;

  constructor(integrationName: string, host: string, ofPerson: boolean) {
    super(
      ofPerson
        ? `${integrationName} now also uses ${host}. The person who started this task has not agreed to that host, so nothing was sent there. Its other hosts still work.`
        : `The team account of ${integrationName} is not allowed for ${host} yet, so nothing was sent there. An admin must connect it again.`,
    );
    this.name = 'TokenHostNotAgreedError';
  }
}
