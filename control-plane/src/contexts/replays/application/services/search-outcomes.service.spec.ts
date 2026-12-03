import { SearchOutcomes } from '@replays/application/services/search-outcomes.service';
import type { Canary } from '@replays/domain/aggregates/canary.aggregate';
import type { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import type { CanaryRepository } from '@replays/domain/repositories/canary.repository';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { CanaryId } from '@replays/domain/value-objects/canary-id.vo';
import type {
  CanaryConfidence,
  CanaryEnding,
  CanaryState,
} from '@replays/domain/value-objects/canary-state';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const PICK = CandidateId.of('cand_pick');
const ENDED = new Date('2026-12-03T10:00:00.000Z');

const outcomesWith = (canary: {
  state: CanaryState;
  because: CanaryEnding;
  confidence: CanaryConfidence | null;
}) =>
  new SearchOutcomes(
    partial<SearchRepository>({
      find: async () =>
        partial<Search>({
          id: SearchId.of('search_1'),
          workspaceId: WorkspaceId.of('ws_1'),
          station: partial<Search['station']>({
            stationId: StationId.of('station_build'),
          }),
          endedAt: ENDED,
          pick: { outcome: 'picked', candidateId: PICK },
          pickedCandidate: PICK,
          proposals: [],
          heldOut: [],
          asks: [],
          requested: [],
          stopReason: 'iterations-spent',
          aim: null,
          seed: partial<Search['seed']>({
            candidateId: CandidateId.of('seed'),
          }),
        }),
    }),
    partial<CandidateRepository>({ findMany: async () => [] }),
    partial<ConfigPullRequestRepository>({
      forCandidate: async () =>
        partial<ConfigPullRequest>({
          id: ConfigPullRequestId.of('pr_1'),
          candidateId: PICK,
          url: null,
          current: 'opened',
          updatedAt: ENDED,
        }),
    }),
    partial<CanaryRepository>({
      ofPullRequest: async () => [
        partial<Canary>({
          id: CanaryId.of('canary_1'),
          candidateId: PICK,
          current: canary.state,
          end: { at: ENDED, because: canary.because, by: null },
          confidence: canary.confidence,
        }),
      ],
    }),
  );

const canaryOf = async (canary: Parameters<typeof outcomesWith>[0]) =>
  (await outcomesWith(canary).ofSearch('search_1'))?.canary;

describe('the canary a search outcome reports', () => {
  it('carries the canary’s own confidence, so a likely pass and an unclear end read as medium', async () => {
    expect(
      await canaryOf({
        state: 'passed',
        because: 'improved',
        confidence: 'high',
      }),
    ).toMatchObject({ result: 'passed', confidence: 'high' });
    expect(
      await canaryOf({
        state: 'passed',
        because: 'likely-improved',
        confidence: 'medium',
      }),
    ).toMatchObject({ result: 'passed', confidence: 'medium' });
    expect(
      await canaryOf({
        state: 'inconclusive',
        because: 'pattern-unclear',
        confidence: 'medium',
      }),
    ).toMatchObject({ result: 'inconclusive', confidence: 'medium' });
    expect(
      await canaryOf({ state: 'failed', because: 'worse', confidence: 'high' }),
    ).toMatchObject({ result: 'worse', confidence: 'high' });
  });
});
