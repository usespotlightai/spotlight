import { REPLAYS_EVENT_MAPPERS } from '@replays/application/integration-events/replays.event-mappers';
import { SearchCandidatePicked } from '@replays/domain/events/search-candidate-picked.event';
import { SearchEnded } from '@replays/domain/events/search-ended.event';
import { SearchPickDeclined } from '@replays/domain/events/search-pick-declined.event';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const SEARCH = SearchId.of('search_1');

const WORKSPACE = WorkspaceId.of('ws_1');

const published = (event: DomainEvent) =>
  REPLAYS_EVENT_MAPPERS.filter((each) => each.from === event.kind).flatMap(
    (each) => {
      const mapped = each.map(event, new Date('2026-12-01T10:00:00.000Z'));

      return mapped ? [mapped] : [];
    },
  );

const SETTLED = {
  kind: 'replays.search-settled.v1',
  searchId: 'search_1',
  workspaceId: 'ws_1',
};

describe('what replays tells other contexts', () => {
  it('publishes that a search settled once it picked a candidate or picked none', () => {
    expect(
      published(
        new SearchCandidatePicked(SEARCH, WORKSPACE, CandidateId.of('cand_1')),
      ),
    ).toEqual([SETTLED]);
    expect(
      published(new SearchPickDeclined(SEARCH, WORKSPACE, 'no-candidate')),
    ).toEqual([SETTLED]);
  });

  it('publishes that a search settled when it stopped short, but not when it finished and still picks', () => {
    expect(
      published(
        new SearchEnded(
          SEARCH,
          WORKSPACE,
          'stopped',
          'seed-unjudged',
          null,
          [],
        ),
      ),
    ).toEqual([SETTLED]);
    expect(
      published(
        new SearchEnded(
          SEARCH,
          WORKSPACE,
          'finished',
          'ceiling-reached',
          null,
          [],
        ),
      ),
    ).toEqual([]);
  });
});
