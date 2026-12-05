import type {
  ChangeDetail,
  RecordedDetail,
} from '@shared-kernel/domain/value-objects/configuration-change.vo';

type Origin =
  | { readonly searchId: string; readonly candidateId: string }
  | { readonly judgeProposalId: string };

export class ConfigPullRequestDetail implements ChangeDetail {
  private constructor(
    readonly origin: Origin,
    readonly candidate: string,
  ) {}

  static of(input: Origin & { candidate: string }): ConfigPullRequestDetail {
    return new ConfigPullRequestDetail(
      'judgeProposalId' in input
        ? { judgeProposalId: input.judgeProposalId }
        : { searchId: input.searchId, candidateId: input.candidateId },
      input.candidate,
    );
  }

  recorded(): RecordedDetail {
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
