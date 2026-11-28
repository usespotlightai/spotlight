import type { TileBones } from '@/lib/insights-tiles';

export const MAINTENANCE_TILES: readonly TileBones[] = [
  { label: 'Corrections per run', detail: true },
  { label: 'Patterns filed', detail: true },
  { label: 'Maintenance pull requests', detail: true },
  { label: 'History checks', detail: true },
  { label: 'Grouping spend this month', wide: true, detail: true },
];
