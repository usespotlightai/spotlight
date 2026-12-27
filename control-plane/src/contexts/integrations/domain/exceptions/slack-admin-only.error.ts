import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class SlackAdminOnlyError extends DomainError {
  readonly kind = 'not-allowed' as const;

  constructor() {
    super('Only a workspace admin can connect Slack.');
    this.name = 'SlackAdminOnlyError';
  }
}
