import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class TeamJudgeVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super(
      "The team's judge changed since you loaded it. Please reload and try again.",
    );
    this.name = 'TeamJudgeVersionConflictError';
  }
}
