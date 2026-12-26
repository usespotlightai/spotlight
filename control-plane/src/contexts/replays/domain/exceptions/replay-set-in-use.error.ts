import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class ReplaySetInUseError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(setId: string) {
    super(
      `Replay set ${setId} is in use. Try again once the replay, search or check waiting for a baseline has finished.`,
    );
    this.name = 'ReplaySetInUseError';
  }
}
