import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class TeamMembershipRequiredError extends DomainError {
  readonly kind = 'not-allowed' as const;

  constructor() {
    super(
      'Only team members and workspace admins can review this team’s changes.',
    );
    this.name = 'TeamMembershipRequiredError';
  }
}
