import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class TeamJudgeAlreadyExistsError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super('This team already has a judge. Import the existing judge.');
    this.name = 'TeamJudgeAlreadyExistsError';
  }
}
