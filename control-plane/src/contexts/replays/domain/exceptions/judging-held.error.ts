import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

/** Judging is held for the team, so nothing that only judging makes worth running starts: the reason is one sentence. */
export class JudgingHeldError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(reason: string) {
    super(reason);
    this.name = 'JudgingHeldError';
  }
}
