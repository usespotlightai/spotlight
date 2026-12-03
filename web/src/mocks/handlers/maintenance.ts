import { delay, type RequestHandler } from 'msw';

import type { Pattern } from '@/lib/maintenance';
import { daysAgo, hoursAgo } from '@/mocks/clock';
import { entryOf } from '@/mocks/entry';
import { api, json, notFound, problem } from '@/mocks/http';
import { searchHolds } from '@/mocks/search';
import { world } from '@/mocks/world';
import { UPKEEP_ID } from '@/mocks/world/memory-upkeeps';
import {
  groupingSpendOf,
  patternRecords,
  lineMaintenanceOf,
  patternDetailOf,
  patternTaskDraftOf,
} from '@/mocks/world/patterns';
import { SAM } from '@/mocks/world/people';

const detailOf = (record: Parameters<typeof patternDetailOf>[0]) =>
  patternDetailOf(record, Object.values(patternRecords()));

const MEMORY_UNDER_REVIEW = 'memory_billing';

const PROPOSED_MEMORY = 'memory_build_map';

const filed = (pattern: Pattern): Pattern => {
  const state: Pattern['state'] =
    pattern.filesTo === 'task' ? 'filed' : 'fixing';
  const route = {
    kind: pattern.filesTo,
    taskId: pattern.filesTo === 'task' ? 'task_billing' : null,
    memoryId:
      pattern.filesTo === 'memory-change'
        ? MEMORY_UNDER_REVIEW
        : pattern.filesTo === 'memory'
          ? PROPOSED_MEMORY
          : null,
    upkeepId: pattern.filesTo === 'memory-change' ? UPKEEP_ID : null,
    by: null,
  };

  if (pattern.source === 'corrections') {
    return { ...pattern, state, route };
  }

  return {
    ...pattern,
    state,
    route,
    fixingSince: hoursAgo(0),
    settling:
      pattern.filesTo === 'memory-change'
        ? null
        : pattern.filesTo === 'team' ||
            pattern.detector === 'checks-after-hand-over' ||
            pattern.detector === 'failing-tool-call' ||
            pattern.detector === 'retry-loop'
          ? { window: 'time', runs: 0, tasks: 0, settlesAt: daysAgo(-14) }
          : {
              window: 'runs',
              runs: 0,
              needs: 10,
              waitingFor:
                pattern.detector === 'rediscovery'
                  ? 'time'
                  : 'runs-on-new-config',
              everyRunCountsAt: daysAgo(-14),
            },
  };
};

const dismissed = (pattern: Pattern): Pattern => ({
  ...pattern,
  state: 'dismissed',
});

const fixedInConfig = (pattern: Pattern): Pattern => ({
  ...pattern,
  state: 'fixing',
  fixingSince: hoursAgo(0),
  searchEnd: null,
  route: {
    kind: 'config',
    taskId: null,
    memoryId: null,
    upkeepId: null,
    by: SAM.id,
  },
  configFix: {
    mergedAt: hoursAgo(0),
    files: null,
    unappliedAt: null,
    unappliedParts: null,
  },
});

const DECIDED = {
  file: filed,
  dismiss: dismissed,
  'fixed-in-config': fixedInConfig,
} as const;

export const maintenanceHandlers: RequestHandler[] = [
  api.get('/teams/:teamId/lines/:lineId/maintenance/patterns', ({ params }) =>
    json(
      lineMaintenanceOf(String(params.lineId), Object.values(patternRecords())),
    ),
  ),

  api.get('/teams/:teamId/maintenance/grouping-spend', () =>
    json(groupingSpendOf()),
  ),

  api.get('/teams/:teamId/maintenance/patterns', ({ params, request }) => {
    const lines = new Set(
      (entryOf(world().lines, String(params.teamId)) ?? []).map(
        (line) => line.id,
      ),
    );

    return json(
      Object.values(patternRecords())
        .map((each) => each.pattern)
        .filter(
          (pattern) =>
            lines.has(pattern.lineId) &&
            pattern.state !== 'watching' &&
            searchHolds(request, pattern.summary),
        )
        .slice(0, 10)
        .map(({ id, lineId, summary, state }) => ({
          id,
          lineId,
          summary,
          state,
        })),
    );
  }),

  api.get('/teams/:teamId/maintenance/patterns/:patternId', ({ params }) => {
    const found = entryOf(patternRecords(), String(params.patternId));

    return found ? json(detailOf(found)) : notFound();
  }),

  api.get(
    '/teams/:teamId/maintenance/patterns/:patternId/task-draft',
    ({ params }) => {
      const found = entryOf(patternRecords(), String(params.patternId));

      if (!found) {
        return notFound();
      }

      return found.pattern.filesTo === 'task'
        ? json(patternTaskDraftOf(found))
        : problem(
            409,
            'The pattern cannot be filed: only a pattern whose cause is in the code goes to a task.',
          );
    },
  ),

  ...(['file', 'dismiss', 'fixed-in-config'] as const).map((verb) =>
    api.post(
      `/teams/:teamId/maintenance/patterns/:patternId/${verb}`,
      async ({ params }) => {
        await delay();
        const found = entryOf(patternRecords(), String(params.patternId));

        if (!found) {
          return notFound();
        }
        const filesNow =
          verb === 'file' &&
          found.pattern.state === 'watching' &&
          found.pattern.source === 'corrections';

        if (found.pattern.state !== 'surfaced' && !filesNow) {
          return problem(
            409,
            'Sorry, someone has already decided this pattern.',
          );
        }

        found.pattern = DECIDED[verb](found.pattern);

        return json(detailOf(found));
      },
    ),
  ),

  api.get('/teams/:teamId/tasks/:taskId/maintenance', ({ params }) => {
    const fixes = Object.values(patternRecords()).find(
      (each) => each.pattern.route?.taskId === params.taskId,
    );

    return json({ fixes: fixes ? detailOf(fixes) : null });
  }),
];
