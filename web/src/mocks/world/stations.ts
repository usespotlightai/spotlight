import type {
  LineSearchResponseDto,
  RunStationResponseDto,
  StationResponseDto,
} from '@/lib/api';

export const LINE_SEARCH: LineSearchResponseDto = {
  enabled: true,
  monthlyCeiling: 50,
  canaryMonthlyCeiling: 40,
  currency: 'USD',
  ceiling: 10,
  period: '7d',
  onAlert: true,
  cooldown: '3d',
  requestsPerDay: 3,
  catastropheMargin: 0.25,
  gateTasks: 6,
  gateWaitDays: 21,
};

/**
 * The question as the control plane composes it from its change and handover questions (REFERENCE_QUESTION in
 * judge-criteria.vo.ts, which is also the API's example of referenceQuestion). The web app cannot import control-plane
 * code, so keep the two the same.
 */
export const REFERENCE_QUESTION =
  'Does the candidate’s change do what the accepted change did? Where the accepted run changed no file: does the candidate’s note come to what the accepted run’s note came to, and hand the task to the same place?';

export const station = (
  over: Partial<StationResponseDto> & {
    id: string;
    key: string;
    name: string;
    position: number;
  },
): StationResponseDto => ({
  color: '#5c66d9',
  description: null,
  harness: null,
  model: null,
  effort: null,
  agentPrompt: null,
  judge: null,
  referenceQuestion:
    (over.kind ?? 'work') === 'work' ? REFERENCE_QUESTION : null,
  alerts: [],
  search:
    (over.kind ?? 'work') === 'work'
      ? {
          ...LINE_SEARCH,
          agent: null,
          iterations: null,
          repeats: null,
          objective: null,
        }
      : null,
  kind: 'work',
  skills: [],
  tools: [],
  passesTo: [],
  ends: false,
  ...over,
});

export const runStationOf = (
  stations: readonly StationResponseDto[],
  stationId: string,
): RunStationResponseDto => {
  const found = stations.find((each) => each.id === stationId);

  return {
    id: stationId,
    name: found?.name ?? '',
    color: found?.color ?? '',
    position: found?.position ?? 0,
    count: stations.length,
  };
};
