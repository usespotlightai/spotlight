import type { SearchCandidatePicked } from '@replays/domain/events/search-candidate-picked.event';
import type { SearchEnded } from '@replays/domain/events/search-ended.event';
import type { SearchPickDeclined } from '@replays/domain/events/search-pick-declined.event';
import {
  SEARCH_SETTLED,
  type SearchSettledIntegrationEvent,
} from '@shared-kernel/application/integration-events/search-settled.integration-event';
import { mapping } from '@shared-kernel/application/ports/integration-event-mapper.port';

const settled = (
  event: SearchCandidatePicked | SearchPickDeclined | SearchEnded,
): SearchSettledIntegrationEvent => ({
  kind: SEARCH_SETTLED,
  searchId: event.searchId.value,
  workspaceId: event.workspaceId.value,
});

export const REPLAYS_EVENT_MAPPERS = [
  mapping<SearchCandidatePicked>('search.candidate-picked', settled),
  mapping<SearchPickDeclined>('search.pick-declined', settled),
  // A finished search picks next; only a search that stopped short has its result now.
  mapping<SearchEnded>('search.ended', (event) =>
    event.state === 'stopped' ? settled(event) : null,
  ),
];
