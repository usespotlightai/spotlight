import type { ReplayCheckId } from '@replays/domain/value-objects/replay-check-id.vo';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';

// What holds a replay set in use: a search, itself or through its replays; a replay outside a search; or a check waiting for its baseline.
export type SetHolder =
  | { readonly kind: 'search'; readonly id: SearchId }
  | { readonly kind: 'replay'; readonly id: ReplayId }
  | { readonly kind: 'check'; readonly id: ReplayCheckId };
