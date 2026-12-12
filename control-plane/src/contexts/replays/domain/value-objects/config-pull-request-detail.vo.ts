import type {
  ChangeDetail,
  RecordedDetail,
} from '@shared-kernel/domain/value-objects/configuration-change.vo';

type Origin =
  | { readonly searchId: string; readonly candidateId: string }
  | { readonly judgeProposalId: string }
  | { readonly raisedTo: number }
  | { readonly reverts: string };

export class ConfigPullRequestDetail implements ChangeDetail {
  private constructor(
    readonly origin: Origin,
    readonly candidate: string,
  ) {}

  static of(input: Origin & { candidate: string }): ConfigPullRequestDetail {
    return new ConfigPullRequestDetail(
      'judgeProposalId' in input
        ? { judgeProposalId: input.judgeProposalId }
        : 'raisedTo' in input
          ? { raisedTo: input.raisedTo }
          : 'reverts' in input
            ? { reverts: input.reverts }
            : { searchId: input.searchId, candidateId: input.candidateId },
      input.candidate,
    );
  }

  recorded(): RecordedDetail {
    if ('raisedTo' in this.origin) {
      return { raisedTo: this.origin.raisedTo, candidate: this.candidate };
    }
    if ('reverts' in this.origin) {
      return { reverts: this.origin.reverts, candidate: this.candidate };
    }

    return 'judgeProposalId' in this.origin
      ? {
          judgeProposal: this.origin.judgeProposalId,
          candidate: this.candidate,
        }
      : {
          search: this.origin.searchId,
          candidateId: this.origin.candidateId,
          candidate: this.candidate,
        };
  }
}
