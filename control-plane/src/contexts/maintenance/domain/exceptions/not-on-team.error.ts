import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class NotOnTeamError extends DomainError {
  readonly kind = 'not-found' as const;

  constructor(teamId: string) {
    super(`Team ${teamId} not found or inaccessible.`);
    this.name = 'NotOnTeamError';
  }
}
