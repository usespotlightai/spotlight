import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class SearchCandidateNameTakenError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(readonly candidateName: string) {
    super(
      `A candidate named ${candidateName} already exists in this search. Choose another name`,
    );
    this.name = 'SearchCandidateNameTakenError';
  }
}
