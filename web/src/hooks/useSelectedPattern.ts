import { useSearchParams } from 'react-router';

import { insightsPath, patternOf, viewOf } from '@/lib/insights';

type SelectedPattern = {
  selected: string | null;
  closedPath: string;
  pathOf: (patternId: string) => string;
};

export function useSelectedPattern(
  slug: string,
  teamId: string,
): SelectedPattern {
  const [params] = useSearchParams();
  const view = viewOf(params);

  return {
    selected: patternOf(view),
    closedPath: insightsPath(slug, teamId, {
      ...view,
      tab: 'patterns',
      filter: {},
    }),
    pathOf: (patternId) =>
      insightsPath(slug, teamId, {
        ...view,
        tab: 'patterns',
        filter: { pattern: patternId },
      }),
  };
}
