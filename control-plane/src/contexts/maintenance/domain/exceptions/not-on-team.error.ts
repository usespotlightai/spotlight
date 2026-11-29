import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class NotOnTeamError extends DomainError {
  readonly kind = 'not-found' as const;

  constructor(teamId: string) {
    super(`No team ${teamId} for this caller.`);
    this.name = 'NotOnTeamError';
  }
}
