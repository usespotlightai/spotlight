import { describe, expect, it } from 'vitest';

import {
  readReplayedCandidates,
  readStationInsights,
  readStationRunningReplays,
} from '@/lib/api';
import { serveMockApi } from '@/mocks/testing';
import { DELIVERY_ID, PLATFORM_ID } from '@/mocks/world';

const IMPLEMENTATION = {
  teamId: PLATFORM_ID,
  lineId: DELIVERY_ID,
  stationId: 'station_implementation',
};

const TRIAGE = { ...IMPLEMENTATION, stationId: 'station_triage' };

describe('the mock station', () => {
  serveMockApi();

  it('groups the implementation runs by config version, newest from the tests-first pull request', async () => {
    const { data } = await readStationInsights({
      path: IMPLEMENTATION,
      query: { last: 200 },
      throwOnError: true,
    });
    const current = data.groups.at(0);
    const runIds = data.groups.flatMap((group) =>
      group.runs.map((run) => run.runId),
    );

    expect(data.groups).toHaveLength(4);
    expect(current?.pullRequest?.url).toBe(
      'https://github.com/acme/config/pull/58',
    );
    expect(runIds).toEqual(
      expect.arrayContaining([
        'run_billing_1',
        'run_postgres_2',
        'run_search_2',
      ]),
    );
    expect(runIds).not.toContain('run_retries_3');
    expect(data.inForce?.tally.runs).toBe(current?.runs.length);
  });

  it('gives other stations lighter history of their own', async () => {
    const { data } = await readStationInsights({
      path: TRIAGE,
      throwOnError: true,
    });
    const runIds = data.groups.flatMap((group) =>
      group.runs.map((run) => run.runId),
    );

    expect(runIds).toEqual(
      expect.arrayContaining(['run_retries_1', 'run_rate_limits_1']),
    );
    expect(runIds).not.toContain('run_checkout_1');
  });

  it('runs a change test and a replay check at Implementation, and nothing at Triage', async () => {
    const { data: implementation } = await readStationRunningReplays({
      path: IMPLEMENTATION,
      throwOnError: true,
    });
    const { data: triage } = await readStationRunningReplays({
      path: TRIAGE,
      throwOnError: true,
    });

    expect(implementation.search?.trigger).toBe('request');
    expect(implementation.checks).toHaveLength(1);
    expect(triage).toEqual({
      search: null,
      calibration: null,
      lastCalibration: null,
      checks: [],
    });
  });

  it('reads the replayed candidates for Insights', async () => {
    const { data } = await readReplayedCandidates({
      path: { teamId: PLATFORM_ID },
      query: { period: '30d' },
      throwOnError: true,
    });
    const billing = (data.stations[0]?.sets ?? []).at(0);

    expect(billing?.setId).toBe('set_billing_work');
    expect(billing?.baseline?.replayId).toBe('replay_live_4');
    expect(billing?.candidates.map((each) => each.name)).toContain(
      'tests-first',
    );
  });
});

describe('the mock station in an empty workspace', () => {
  serveMockApi('empty');

  it('answers empty', async () => {
    const { data: outcomes } = await readStationInsights({
      path: IMPLEMENTATION,
      throwOnError: true,
    });
    const { data: candidates } = await readReplayedCandidates({
      path: { teamId: PLATFORM_ID },
      query: { period: '30d' },
      throwOnError: true,
    });

    expect(outcomes).toEqual({
      stationId: 'station_implementation',
      groups: [],
      inForce: null,
    });
    expect(candidates.stations).toEqual([]);
  });
});
