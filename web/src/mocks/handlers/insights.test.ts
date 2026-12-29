import { describe, expect, it } from 'vitest';

import {
  listInsightsPullRequests,
  listInsightsTraces,
  readInsightsAgentConfigs,
  readInsightsChanges,
  readInsightsCost,
  readInsightsFlow,
  readInsightsMemory,
  readInsightsOverview,
  readInsightsPeople,
  readInsightsPullRequests,
  readInsightsShipping,
  readInsightsStations,
  readInsightsTools,
} from '@/lib/api';
import { serveMockApi } from '@/mocks/testing';
import { PLATFORM_ID } from '@/mocks/world';
import { countsAsFailed } from '@/mocks/world/insights-history';
import { FINGERPRINTS } from '@/mocks/world/station-history';

const team = { teamId: PLATFORM_ID };

const IMPLEMENTATION = 'station_implementation';

describe('the mock insights', () => {
  serveMockApi();

  it('flags only Implementation as worth improving, for its sent-back rate and cost', async () => {
    const { data } = await readInsightsOverview({
      path: team,
      query: { period: '30d' },
      throwOnError: true,
    });

    expect(data.worthImproving.map((each) => each.stationId)).toEqual([
      IMPLEMENTATION,
    ]);
    expect(
      data.worthImproving[0]?.signals.map((each) => each.signal).sort(),
    ).toEqual(['cost', 'sent-back']);
    expect(data.worthImproving[0]?.signals.every((each) => each.rose)).toBe(
      true,
    );
    expect(data.output).toHaveLength(30);
  });

  it('answers a shorter period with smaller totals', async () => {
    const read = async (period: '7d' | '30d' | '90d') =>
      (
        await readInsightsOverview({
          path: team,
          query: { period },
          throwOnError: true,
        })
      ).data.headline.runs;

    const [week, month, quarter] = await Promise.all([
      read('7d'),
      read('30d'),
      read('90d'),
    ]);

    expect(week).toBeGreaterThan(0);
    expect(week).toBeLessThan(month);
    expect(month).toBeLessThan(quarter);
  });

  it('counts the same runs on the overview, the stations and the traces', async () => {
    const query = { period: '30d' as const };
    const [overview, stations, traces, cost] = await Promise.all([
      readInsightsOverview({ path: team, query, throwOnError: true }),
      readInsightsStations({ path: team, query, throwOnError: true }),
      listInsightsTraces({
        path: team,
        query: { range: '30d' },
        throwOnError: true,
      }),
      readInsightsCost({ path: team, query, throwOnError: true }),
    ]);
    const ended = traces.data.traces
      .flatMap((trace) => trace.runs)
      .filter((run) => run.ending !== null);

    expect(stations.data.team.runs).toBe(overview.data.headline.runs);
    expect(ended).toHaveLength(overview.data.headline.runs);
    expect(cost.data.cost.spend).toEqual(overview.data.headline.spend);
    expect(traces.data.volume.reduce((sum, each) => sum + each.count, 0)).toBe(
      traces.data.traces.length,
    );
  });

  it('filters the traces to the runs at a station with an outcome, and counts every run of each task', async () => {
    const { data } = await listInsightsTraces({
      path: team,
      query: { range: '30d', stationId: IMPLEMENTATION, outcome: 'failed' },
      throwOnError: true,
    });
    const runs = data.traces.flatMap((trace) => trace.runs);
    const { data: stations } = await readInsightsStations({
      path: team,
      query: { period: '30d' },
      throwOnError: true,
    });

    expect(
      runs.every(
        (run) =>
          run.station?.stationId === IMPLEMENTATION && countsAsFailed(run),
      ),
    ).toBe(true);
    expect(data.traces.some((trace) => trace.total > trace.runs.length)).toBe(
      true,
    );
    expect(runs.length).toBe(
      stations.stations.find((each) => each.stationId === IMPLEMENTATION)?.tally
        .failed,
    );
  });

  it('answers the flow, people and cost of the period', async () => {
    const query = { period: '30d' as const };
    const [flow, people, cost] = await Promise.all([
      readInsightsFlow({ path: team, query, throwOnError: true }),
      readInsightsPeople({ path: team, query, throwOnError: true }),
      readInsightsCost({ path: team, query, throwOnError: true }),
    ]);

    expect(flow.data.flow.stations.map((each) => each.stationId)).toContain(
      IMPLEMENTATION,
    );
    expect(flow.data.flow.delivery.merged).toBeGreaterThan(0);
    expect(people.data.load.unanswered).toBe(3);
    expect(people.data.agentAnswers?.answered).toBeGreaterThan(0);
    expect(
      people.data.adoption.people
        .map((each) => each.name)
        .sort((a, b) => (a ?? '').localeCompare(b ?? '')),
    ).toEqual(['Maya Chen', 'Priya Nair', 'Sam Rivera', 'Tom Becker']);
    expect(
      cost.data.cost.byHarness
        .filter((each) => each.kind === 'harness')
        .map((each) => each.key)
        .sort((a, b) => (a ?? '').localeCompare(b ?? '')),
    ).toEqual(['claude-code', 'codex']);
    expect(
      cost.data.cost.byHarness.reduce(
        (sum, each) => sum + (each.share ?? 0),
        0,
      ),
    ).toBeCloseTo(1, 1);
    expect(cost.data.cost.byStation[0]?.key).toBe(IMPLEMENTATION);
  });

  it('marks the tests-first version of Implementation among the config changes', async () => {
    const { data } = await readInsightsChanges({
      path: team,
      query: { period: '30d' },
      throwOnError: true,
    });

    expect(data.markers[0]?.stationId).toBe(IMPLEMENTATION);
    expect(data.markers[0]?.fingerprint).toBe(FINGERPRINTS.tests);
    expect(data.markers.map((each) => each.fingerprint)).toContain(
      FINGERPRINTS.effort,
    );
  });

  it('compares agent configs for the team and for one station', async () => {
    const [team_, station] = await Promise.all([
      readInsightsAgentConfigs({
        path: team,
        query: { period: '30d' },
        throwOnError: true,
      }),
      readInsightsAgentConfigs({
        path: team,
        query: { period: '30d', stationId: IMPLEMENTATION },
        throwOnError: true,
      }),
    ]);

    expect(team_.data.agentConfigs.map((each) => each.harness)).toContain(
      'codex',
    );
    expect(
      station.data.agentConfigs
        .map((each) => each.effort)
        .sort((a, b) => (a ?? '').localeCompare(b ?? '')),
    ).toEqual(['high', 'medium']);
  });

  it('answers the tools and memory of the period', async () => {
    const query = { period: '30d' as const };
    const [tools, memory] = await Promise.all([
      readInsightsTools({ path: team, query, throwOnError: true }),
      readInsightsMemory({ path: team, query, throwOnError: true }),
    ]);

    expect(tools.data.skills.map((each) => each.key)).toContain(
      'grafana-dashboards',
    );
    expect(tools.data.servers.map((each) => each.server).sort()).toEqual([
      'linear',
      'sentry',
      'slack',
    ]);
    expect(memory.data.runsBriefed).toBeGreaterThan(0);
    expect(memory.data.withoutMemories.runs).toBeGreaterThan(0);
    expect(memory.data.forgotten.map((each) => each.key)).toEqual([
      'delivery/flaky-checkout-test',
    ]);
  });

  it('answers the pull requests and their list from the same repositories', async () => {
    const query = { period: '30d' as const };
    const [summary, list, overview] = await Promise.all([
      readInsightsPullRequests({ path: team, query, throwOnError: true }),
      listInsightsPullRequests({
        path: team,
        query: { ...query, author: 'spotlight', state: 'merged' },
        throwOnError: true,
      }),
      readInsightsOverview({ path: team, query, throwOnError: true }),
    ]);

    expect(summary.data.repositories).toEqual(['acme/api', 'acme/worker']);
    expect(summary.data.spotlightShare.authored).toBe(
      overview.data.headline.mergedPullRequests,
    );
    expect(list.data.total).toBe(summary.data.spotlightShare.authored);
    expect(
      list.data.pullRequests.every((each) => each.by === 'spotlight'),
    ).toBe(true);
  });

  it('keeps the world’s own pull requests at their numbers', async () => {
    const { data } = await listInsightsPullRequests({
      path: team,
      query: { period: '30d', size: 200 },
      throwOnError: true,
    });
    const numbers = data.pullRequests
      .filter((each) => each.repository === 'acme/api')
      .map((each) => each.number);

    expect(numbers).toContain(412);
    expect(numbers).toContain(431);
    expect(new Set(numbers).size).toBe(numbers.length);
  });

  it('answers what the agents ship', async () => {
    const { data } = await readInsightsShipping({
      path: team,
      query: { period: '30d' },
      throwOnError: true,
    });

    expect(data.shippedAny).toBe(true);
    expect(data.mergeDays).toHaveLength(30);
    expect(
      data.pipeline.layouts.stations.map((each) => each.stationId),
    ).toContain(IMPLEMENTATION);
  });
});

describe('the mock insights of a fresh workspace', () => {
  serveMockApi('empty');

  it('answers every tab empty', async () => {
    const query = { period: '30d' as const };
    const [overview, stations, traces, changes, pullRequests, list, shipping] =
      await Promise.all([
        readInsightsOverview({ path: team, query, throwOnError: true }),
        readInsightsStations({ path: team, query, throwOnError: true }),
        listInsightsTraces({
          path: team,
          query: { range: '30d' },
          throwOnError: true,
        }),
        readInsightsChanges({ path: team, query, throwOnError: true }),
        readInsightsPullRequests({ path: team, query, throwOnError: true }),
        listInsightsPullRequests({ path: team, query, throwOnError: true }),
        readInsightsShipping({ path: team, query, throwOnError: true }),
      ]);

    expect(overview.data.headline.runs).toBe(0);
    expect(overview.data.worthImproving).toEqual([]);
    expect(stations.data.stations).toEqual([]);
    expect(traces.data.traces).toEqual([]);
    expect(traces.data.volume.every((each) => each.count === 0)).toBe(true);
    expect(changes.data.markers).toEqual([]);
    expect(pullRequests.data.total).toBe(0);
    expect(list.data.pullRequests).toEqual([]);
    expect(shipping.data.shippedAny).toBe(false);
  });

  it('answers the other tabs with their zero shape', async () => {
    const query = { period: '30d' as const };
    const [cost, flow, people, tools, memory, agentConfigs] = await Promise.all(
      [
        readInsightsCost({ path: team, query, throwOnError: true }),
        readInsightsFlow({ path: team, query, throwOnError: true }),
        readInsightsPeople({ path: team, query, throwOnError: true }),
        readInsightsTools({ path: team, query, throwOnError: true }),
        readInsightsMemory({ path: team, query, throwOnError: true }),
        readInsightsAgentConfigs({ path: team, query, throwOnError: true }),
      ],
    );

    expect(cost.data.cost.spend).toBeNull();
    expect(flow.data.flow.stations).toEqual([]);
    expect(people.data.adoption.people).toEqual([]);
    expect(people.data.agentAnswers).toMatchObject({
      answered: 0,
      passedOn: 0,
      corrected: 0,
      handledShare: null,
    });
    expect(tools.data.skills).toEqual([]);
    expect(memory.data.standingCount).toBe(0);
    expect(agentConfigs.data.agentConfigs).toEqual([]);
  });
});
