import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class AgentWouldStartOrStopError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor() {
    super(
      'By the time this change was sent, it would have started or stopped an agent. Make the change again if you still want it.',
    );
    this.name = 'AgentWouldStartOrStopError';
  }
}
