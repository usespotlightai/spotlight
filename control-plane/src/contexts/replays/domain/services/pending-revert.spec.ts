import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import { BY, later, NOW, STATION } from '@replays/domain/replays.fake-spec';
import { pendingRevertOf } from '@replays/domain/services/pending-revert';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { describe, expect, it } from 'vitest';

const SOURCE = {
  repository: Repository.of('acme/platform'),
  path: 'teams/core/delivery.tf',
};

const BASED_ON = StationFingerprint.of('d'.repeat(64));

const PROPOSED = StationFingerprint.of('e'.repeat(64));

const opened = (number: number, basedOn = BASED_ON, proposing = PROPOSED) => ({
  url: PullRequestUrl.of(`https://github.com/acme/platform/pull/${number}`),
  number,
  hostId: 700 + number,
  repository: Repository.of('acme/platform'),
  basedOn,
  proposing,
});

const PICK = ConfigPullRequest.pick({
  id: ConfigPullRequestId.of('pr_1'),
  searchId: SearchId.of('5d1e2f3a-4b5c-4d6e'),
  candidateId: CandidateId.of('candidate_terse'),
  station: STATION,
  stationKey: 'build',
  candidateName: CandidateName.rehydrate('terse'),
  lineKey: 'delivery',
  source: SOURCE,
  at: NOW,
  by: BY,
})
  .open(opened(7), later(5))
  .recordHostClose({ merged: true, at: later(9) })
  .liveSeen({ fingerprint: PROPOSED, status: null }, later(10));

const REVERT = ConfigPullRequest.proposeRevert({
  id: ConfigPullRequestId.of('pr_2'),
  of: PICK,
  lineKey: 'delivery',
  source: SOURCE,
  at: later(20),
  by: BY,
}).open(opened(8, PROPOSED, BASED_ON), later(21));

describe('the revert a refused search points to (R11-P3-45)', () => {
  it('is the open revert, or a closed one while the change it undoes is live', () => {
    const closed = REVERT.recordHostClose({ merged: false, at: later(22) });

    expect(pendingRevertOf([REVERT], [PICK])).toBe(REVERT);
    expect(pendingRevertOf([closed], [PICK])).toBe(closed);
    expect(
      pendingRevertOf(
        [closed],
        [PICK.liveSeen({ fingerprint: BASED_ON, status: null }, later(23))],
      ),
    ).toBeNull();
    expect(pendingRevertOf([], [PICK])).toBeNull();
  });
});
