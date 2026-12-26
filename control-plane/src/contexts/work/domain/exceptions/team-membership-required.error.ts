import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class TeamMembershipRequiredError extends DomainError {
  readonly kind = 'not-allowed' as const;

  constructor() {
    super('Only team members and workspace admins can edit this team’s tasks.');
    this.name = 'TeamMembershipRequiredError';
  }
}
