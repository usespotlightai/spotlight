import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export type TeamJudgeField = 'harness' | 'profile' | 'model' | 'effort';

export class InvalidTeamJudgeError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(
    readonly field: TeamJudgeField,
    readonly because: string,
  ) {
    super(because);
    this.name = 'InvalidTeamJudgeError';
  }
}
