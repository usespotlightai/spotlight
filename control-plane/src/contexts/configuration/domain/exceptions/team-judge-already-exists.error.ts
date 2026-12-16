import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class TeamJudgeAlreadyExistsError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super('The team already has a judge. Please import it instead.');
    this.name = 'TeamJudgeAlreadyExistsError';
  }
}
