import { InvalidSearchError } from '@replays/domain/exceptions/invalid-search.error';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import type { Hypothesis } from '@replays/domain/value-objects/hypothesis.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

// The id keys the station's request count; no candidate has it. Asked by a person, or by Spotlight (null) for a pattern it found.
export class SearchAsk {
  private constructor(
    readonly id: CandidateId,
    readonly name: CandidateName,
    readonly hypothesis: Hypothesis,
    readonly requestedBy: UserId | null,
    readonly from: number,
  ) {}

  static of(input: {
    id: CandidateId;
    name: CandidateName;
    hypothesis: Hypothesis;
    requestedBy: UserId | null;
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

  isAskedBy(requester: UserId | null): boolean {
    return this.requestedBy === null
      ? requester === null
      : requester !== null && this.requestedBy.equals(requester);
  }

  get bySpotlight(): boolean {
    return this.requestedBy === null;
  }
}
