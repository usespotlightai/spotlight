import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class OtherSlackWorkspaceError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(connected: string) {
    super(
      `Your workspace is connected to ${connected} in Slack. Please disconnect it first.`,
    );
    this.name = 'OtherSlackWorkspaceError';
  }
}
