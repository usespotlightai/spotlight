import type { SetHealth } from '@replays/domain/services/set-health';
import type { SearchObjective } from '@replays/domain/value-objects/search-objective';

// A search for a pattern aims at the pattern's claim, whatever the line asks of its other searches.
export const objectiveFor = (
  requested: SearchObjective | null,
  health: SetHealth,
  aimed: boolean,
): SearchObjective =>
  aimed
    ? 'pattern'
    : (requested ?? (health.saturation?.saturated ? 'cost' : 'success'));
