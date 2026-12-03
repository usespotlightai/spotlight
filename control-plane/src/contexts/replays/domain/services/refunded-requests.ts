import type { Search } from '@replays/domain/aggregates/search.aggregate';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { isWithoutAVerdict } from '@replays/domain/value-objects/search-stop-reason';

// The requests an ended search gives back to the station's day: all it holds, when it stopped without a verdict on what it was asked.
export const refundedRequestsOf = (
  search: Search,
): ((request: CandidateId) => boolean) => {
  const { stopReason } = search;

  return !search.isActive &&
    stopReason !== null &&
    isWithoutAVerdict(stopReason)
    ? (request) => search.holdsRequest(request)
    : () => false;
};
