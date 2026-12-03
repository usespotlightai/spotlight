import type { RequestHandler } from 'msw';

import { api, json, notFound } from '@/mocks/http';
import { replayedCandidates } from '@/mocks/world/station-candidates';
import { stationOf, stationRunOutcomes } from '@/mocks/world/station-insights';
import { stationRunningReplaysOf } from '@/mocks/world/station-running-replays';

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

  // No canary has run in the mock world.
  api.get('/teams/:teamId/canaries', () => json({ items: [] })),

  api.get(`${STATION}/running-replays`, ({ params }) => {
    const { teamId, lineId, stationId } = placeOf(params);

    return stationOf(teamId, lineId, stationId)
      ? json(stationRunningReplaysOf(stationId))
      : notFound();
  }),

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
