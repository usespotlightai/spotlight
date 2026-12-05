import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export type StationJudgeField = 'claims' | 'passThreshold' | 'mustHold';

export class InvalidStationJudgeError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(
    readonly field: StationJudgeField,
    reason: string,
  ) {
    super(`Judge ${field} ${reason}.`);
    this.name = 'InvalidStationJudgeError';
  }
}
