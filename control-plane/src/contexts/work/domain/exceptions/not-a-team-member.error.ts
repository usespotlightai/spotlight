import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class NotATeamMemberError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor() {
    super('Choose an assignee who belongs to this team.');
    this.name = 'NotATeamMemberError';
  }
}
