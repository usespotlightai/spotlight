import { delay, type RequestHandler } from 'msw';

import type { Pattern } from '@/lib/maintenance';
import { daysAgo, hoursAgo } from '@/mocks/clock';
import { entryOf } from '@/mocks/entry';
import { api, json, notFound, problem } from '@/mocks/http';
import { searchHolds } from '@/mocks/search';
import { world } from '@/mocks/world';
import {
  groupingSpendOf,
  patternRecords,
  lineMaintenanceOf,
  patternDetailOf,
  patternTaskDraftOf,
  patternViewer,
} from '@/mocks/world/patterns';

const detailOf = (record: Parameters<typeof patternDetailOf>[0]) =>
  patternDetailOf(record, Object.values(patternRecords()));

// Corrections the team retracted in this session of the mock, with when.
const retracted = new Map<string, string>();

const taskCorrectionsOf = (taskId: string) =>
  Object.values(patternRecords())
    .flatMap((record) => record.corrections)
    .filter((each) => each.taskId === taskId)
    .map((each) => ({
      id: each.id,
      source: each.source,
      text: each.text,
      at: each.at,
      retracted: retracted.has(each.id),
      retraction: retracted.has(each.id)
        ? { by: 'user_1', at: retracted.get(each.id) ?? '' }
        : null,
      causeUnknown: false,
      mayChange: patternViewer().mayChange,
    }));

const correctionNamed = (correctionId: string) =>
  Object.values(patternRecords())
    .flatMap((record) => record.corrections)
    .find((each) => each.id === correctionId);

const PROPOSED_MEMORY = 'memory_build_map';

const filed = (pattern: Pattern): Pattern => {
  const state: Pattern['state'] =
    pattern.filesTo === 'task' ? 'filed' : 'fixing';
  const route = {
    kind: pattern.filesTo,
    taskId: pattern.filesTo === 'task' ? 'task_billing' : null,
    proposalId: pattern.filesTo === 'memory' ? PROPOSED_MEMORY : null,
    revisionId: pattern.filesTo === 'memory-change' ? 'revision_billing' : null,
    retirementId:
      pattern.filesTo === 'memory-change' ? 'retirement_billing' : null,
    pullRequest:
      pattern.filesTo === 'memory-change'
        ? {
            url: 'https://github.com/acme/handbook/pull/45',
            state: 'open' as const,
          }
        : null,
  };

  // Nothing is fixed before the task or the station search merged something.
  const isFixed = pattern.filesTo !== 'task' && pattern.filesTo !== 'search';
  const fixingSince = isFixed ? hoursAgo(0) : null;

  if (pattern.source === 'corrections') {
    return { ...pattern, state, route, fixingSince };
  }

  return {
    ...pattern,
    state,
    route,
    fixingSince,
    settling:
      !isFixed || pattern.filesTo === 'memory-change'
        ? null
        : pattern.detector === 'checks-after-hand-over' ||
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

const DECIDED = {
  file: filed,
  dismiss: dismissed,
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

  ...(['file', 'dismiss'] as const).map((verb) =>
    api.post(
      `/teams/:teamId/maintenance/patterns/:patternId/${verb}`,
      async ({ params }) => {
        await delay();
        const found = entryOf(patternRecords(), String(params.patternId));

        if (!found) {
          return notFound();
        }
        if (verb === 'file' && found.pattern.filesTo === 'team') {
          return problem(
            422,
            'A pattern is about how the team works, so it settles from when it surfaces and is never filed.',
          );
        }

        const filesNow =
          verb === 'file' &&
          found.pattern.state === 'watching' &&
          found.pattern.source === 'corrections';
        const dismissesSettling =
          verb === 'dismiss' &&
          found.pattern.state === 'fixing' &&
          found.pattern.route?.kind === 'team';

        if (
          found.pattern.state !== 'surfaced' &&
          !filesNow &&
          !dismissesSettling
        ) {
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

  api.get('/teams/:teamId/tasks/:taskId/corrections', ({ params }) =>
    json(taskCorrectionsOf(String(params.taskId))),
  ),

  ...(['put', 'delete'] as const).map((method) =>
    api[method](
      '/teams/:teamId/corrections/:correctionId/retraction',
      ({ params }) => {
        const found = correctionNamed(String(params.correctionId));

        if (!found) {
          return notFound();
        }

        if (method === 'put') {
          retracted.set(found.id, new Date().toISOString());
        } else {
          retracted.delete(found.id);
        }

        return json(
          taskCorrectionsOf(found.taskId).find((each) => each.id === found.id),
        );
      },
    ),
  ),
];
