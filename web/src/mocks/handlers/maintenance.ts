import { delay, type RequestHandler } from 'msw';

import type { Pattern } from '@/lib/maintenance';
import { daysAgo, hoursAgo } from '@/mocks/clock';
import { entryOf } from '@/mocks/entry';
import { api, json, notFound, problem } from '@/mocks/http';
import {
  patternRecords,
  lineMaintenanceOf,
  patternDetailOf,
} from '@/mocks/world/patterns';

const detailOf = (record: Parameters<typeof patternDetailOf>[0]) =>
  patternDetailOf(record, Object.values(patternRecords()));

const ROUTES = {
  codebase: 'task',
  station: 'search',
  process: 'memory',
} as const;

const filed = (pattern: Pattern): Pattern => {
  const state: Pattern['state'] =
    pattern.type === 'codebase' ? 'filed' : 'fixing';
  const route = {
    kind: ROUTES[pattern.type],
    taskId: pattern.type === 'codebase' ? 'task_billing' : null,
    memoryId: null,
  };

  return pattern.source === 'usage'
    ? {
        ...pattern,
        state,
        route,
        fixingSince: hoursAgo(0),
        settling: {
          runs: 0,
          needs: 10,
          waitingFor: 'runs-on-new-config',
          everyRunCountsAt: daysAgo(-14),
        },
      }
    : { ...pattern, state, route };
};

const dismissed = (pattern: Pattern): Pattern => ({
  ...pattern,
  state: 'dismissed',
});

export const maintenanceHandlers: RequestHandler[] = [
  api.get('/teams/:teamId/lines/:lineId/maintenance/patterns', ({ params }) =>
    json(
      lineMaintenanceOf(String(params.lineId), Object.values(patternRecords())),
    ),
  ),

  api.get('/teams/:teamId/maintenance/patterns/:patternId', ({ params }) => {
    const found = entryOf(patternRecords(), String(params.patternId));

    return found ? json(detailOf(found)) : notFound();
  }),

  ...(['file', 'dismiss'] as const).map((verb) =>
    api.post(
      `/teams/:teamId/maintenance/patterns/:patternId/${verb}`,
      async ({ params }) => {
        await delay();
        const found = entryOf(patternRecords(), String(params.patternId));

        if (!found) {
          return notFound();
        }
        if (found.pattern.state !== 'surfaced') {
          return problem(
            409,
            'Sorry, someone has already decided this pattern.',
          );
        }

        found.pattern =
          verb === 'file' ? filed(found.pattern) : dismissed(found.pattern);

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
