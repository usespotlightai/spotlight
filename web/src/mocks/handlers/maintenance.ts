import { delay, type RequestHandler } from 'msw';

import { entryOf } from '@/mocks/entry';
import { api, json, notFound, problem } from '@/mocks/http';
import {
  correctionPatterns,
  lineMaintenanceOf,
  patternDetailOf,
} from '@/mocks/world/correction-patterns';

const detailOf = (record: Parameters<typeof patternDetailOf>[0]) =>
  patternDetailOf(record, Object.values(correctionPatterns()));

const ROUTES = {
  codebase: 'task',
  station: 'search',
  process: 'memory',
} as const;

export const maintenanceHandlers: RequestHandler[] = [
  api.get('/teams/:teamId/lines/:lineId/maintenance/patterns', ({ params }) =>
    json(
      lineMaintenanceOf(
        String(params.lineId),
        Object.values(correctionPatterns()),
      ),
    ),
  ),

  api.get('/teams/:teamId/maintenance/patterns/:patternId', ({ params }) => {
    const found = entryOf(correctionPatterns(), String(params.patternId));

    return found ? json(detailOf(found)) : notFound();
  }),

  ...(['file', 'dismiss'] as const).map((verb) =>
    api.post(
      `/teams/:teamId/maintenance/patterns/:patternId/${verb}`,
      async ({ params }) => {
        await delay();
        const found = entryOf(correctionPatterns(), String(params.patternId));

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
          verb === 'file'
            ? {
                ...found.pattern,
                state: found.pattern.type === 'codebase' ? 'filed' : 'fixing',
                route: {
                  kind: ROUTES[found.pattern.type],
                  taskId:
                    found.pattern.type === 'codebase' ? 'task_billing' : null,
                  memoryId: null,
                },
              }
            : { ...found.pattern, state: 'dismissed' };

        return json(detailOf(found));
      },
    ),
  ),

  api.get('/teams/:teamId/tasks/:taskId/maintenance', ({ params }) => {
    const fixes = Object.values(correctionPatterns()).find(
      (each) => each.pattern.route?.taskId === params.taskId,
    );

    return json({ fixes: fixes ? detailOf(fixes) : null });
  }),
];
