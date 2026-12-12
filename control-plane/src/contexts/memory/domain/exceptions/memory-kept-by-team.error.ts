import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class MemoryKeptByTeamError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(
    readonly revisionId: string,
    readonly heldForDays: number,
  ) {
    super(
      `The team kept memory ${revisionId} against the same finding in the last ${heldForDays} days.`,
    );
    this.name = 'MemoryKeptByTeamError';
  }
}
