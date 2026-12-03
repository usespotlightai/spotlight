import { InvalidSearchError } from '@replays/domain/exceptions/invalid-search.error';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import type { Hypothesis } from '@replays/domain/value-objects/hypothesis.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

// A problem someone asked a search to fix without proposing a change: the search agent gets it as evidence and must propose the change itself. The id counts it as a request at the station; no candidate has it.
export class SearchAsk {
  private constructor(
    readonly id: CandidateId,
    readonly name: CandidateName,
    readonly hypothesis: Hypothesis,
    readonly requestedBy: UserId,
    readonly from: number,
  ) {}

  static of(input: {
    id: CandidateId;
    name: CandidateName;
    hypothesis: Hypothesis;
    requestedBy: UserId;
    from: number;
  }): SearchAsk {
    if (!Number.isInteger(input.from) || input.from < 1) {
      throw new InvalidSearchError('asks from an iteration numbered from 1 on');
    }

    return new SearchAsk(
      input.id,
      input.name,
      input.hypothesis,
      input.requestedBy,
      input.from,
    );
  }

  isNamed(name: CandidateName): boolean {
    return this.name.equals(name);
  }
}
