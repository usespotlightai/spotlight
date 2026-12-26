import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class HeldJudgeProposalOutdatedError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(stationKey: string) {
    super(
      `The live config of the ${stationKey} station changed since Spotlight proved the judge proposal it holds, so the proposal can no longer be sent.`,
    );
    this.name = 'HeldJudgeProposalOutdatedError';
  }
}
