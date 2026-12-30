import type { RequestHandler } from 'msw';

import { api, json, noContent, notFound, problem } from '@/mocks/http';
import { canariesOf, stopCanary } from '@/mocks/world/canaries';
import { stationCalibrationOf } from '@/mocks/world/station-calibration';
import { replayedCandidates } from '@/mocks/world/station-candidates';
import { stationOf, stationRunOutcomes } from '@/mocks/world/station-insights';
import {
  dropReplaySetEntry,
  replaySetOf,
} from '@/mocks/world/station-replay-set';
import { stationRunningReplaysOf } from '@/mocks/world/station-running-replays';
import {
  calibrationPlanOf,
  stationSearchabilityOf,
} from '@/mocks/world/station-searchability';

const STATION = '/teams/:teamId/lines/:lineId/stations/:stationId';

type Params = Record<string, string | readonly string[] | undefined>;

const param = (params: Params, name: string): string =>
  String(params[name] ?? '');

const placeOf = (params: Params) => ({
  teamId: param(params, 'teamId'),
  lineId: param(params, 'lineId'),
  stationId: param(params, 'stationId'),
});

export const stationHandlers: RequestHandler[] = [
  api.get(`${STATION}/insights`, ({ params, request }) => {
    const { teamId, lineId, stationId } = placeOf(params);
    const last = new URL(request.url).searchParams.get('last');

    return stationOf(teamId, lineId, stationId)
      ? json(
          stationRunOutcomes(
            teamId,
            lineId,
            stationId,
            last === null ? null : Number(last),
          ),
        )
      : notFound();
  }),

  api.get('/teams/:teamId/canaries', ({ params }) =>
    json({ items: canariesOf(param(params, 'teamId')) }),
  ),

  api.post('/teams/:teamId/canaries/:canaryId/stop', ({ params }) =>
    stopCanary(param(params, 'teamId'), param(params, 'canaryId'))
      ? noContent()
      : problem(409, 'The canary has already ended.'),
  ),

  api.get(`${STATION}/running-replays`, ({ params }) => {
    const { teamId, lineId, stationId } = placeOf(params);

    return stationOf(teamId, lineId, stationId)
      ? json(stationRunningReplaysOf(stationId))
      : notFound();
  }),

  api.get('/teams/:teamId/stations/:stationId/searchability', ({ params }) =>
    json(stationSearchabilityOf(param(params, 'stationId'))),
  ),

  api.get('/teams/:teamId/stations/:stationId/calibration', ({ params }) =>
    json(stationCalibrationOf(param(params, 'stationId'))),
  ),

  api.get('/teams/:teamId/stations/:stationId/calibration/plan', ({ params }) =>
    json(calibrationPlanOf(param(params, 'stationId'))),
  ),

  api.post('/teams/:teamId/stations/:stationId/calibration', () =>
    problem(409, 'The mock world doesn’t replay.'),
  ),

  api.post('/teams/:teamId/stations/:stationId/ceiling-raises', () =>
    problem(409, 'The mock world doesn’t open pull requests.'),
  ),

  api.get('/teams/:teamId/stations/:stationId/replay-set', ({ params }) => {
    const set = replaySetOf(param(params, 'stationId'));

    return set ? json(set) : notFound();
  }),

  api.delete(
    '/teams/:teamId/stations/:stationId/replay-set/entries/:runId',
    ({ params }) => {
      const set = dropReplaySetEntry(
        param(params, 'stationId'),
        param(params, 'runId'),
      );

      return set ? json(set) : notFound();
    },
  ),

  api.get('/teams/:teamId/replayed-candidates', ({ params, request }) => {
    const period = new URL(request.url).searchParams.get('period') ?? '30d';

    return json(
      replayedCandidates(
        param(params, 'teamId'),
        period === '7d' || period === '90d' ? period : '30d',
      ),
    );
  }),
];
