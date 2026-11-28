import type { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import type { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import type { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export type JudgingRequest =
  | {
      readonly judged: true;
      readonly teamId: TeamId;
      readonly criteria: JudgeCriteria;
      readonly reference: AcceptedReference;
    }
  | {
      readonly judged: false;
      readonly failure: 'interrupted' | 'no-reference';
    };

export const judgingRequestOf = (
  candidate: Candidate | null,
  accepted: AcceptedReference | undefined,
): JudgingRequest => {
  if (!candidate) {
    return { judged: false, failure: 'interrupted' };
  }
  if (!accepted) {
    return { judged: false, failure: 'no-reference' };
  }

  return {
    judged: true,
    teamId: candidate.teamId,
    criteria: candidate.judge,
    reference: accepted,
  };
};
