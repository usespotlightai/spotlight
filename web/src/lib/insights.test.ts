import { describe, expect, it } from 'vitest';

import type {
  LineResponseDto,
  RunTallyResponseDto,
  StationResponseDto,
} from '@/lib/api';
import {
  type Delta,
  formatDuration,
  formatFilterValue,
  formatRunFailure,
  formatSignal,
  formatSlowest,
  formatStation,
  formatTaskFailure,
  type Headline,
  type HeadlineChanges,
  headlineTiles,
  insightsPath,
  lastPageOf,
  pageShownOf,
  paramsOf,
  sankeyLayout,
  leftOutNote,
  sankeyOf,
  shownDeltaOf,
  sliceFilter,
  sliceNamer,
  stationNamesOf,
  outcomeChangesOf,
  tallyTiles,
  viewOf,
} from '@/lib/insights';
import { partial } from '@/test/partial';

const HOUR = 3_600_000;

const headline = (over: Partial<Headline> = {}): Headline => ({
  spend: { amount: 120, currency: 'USD' },
  unpriced: 0,
  mixedCurrencies: false,
  runs: 40,
  tasks: 10,
  mergedPullRequests: 8,
  closedPullRequests: 2,
  mergeRate: 0.8,
  costPerMerge: { amount: 15, currency: 'USD' },
  taskToMerge: { p50Ms: 26 * HOUR, p90Ms: 72 * HOUR, count: 8 },
  actions: 30,
  actionsPerTask: 3,
  activePeople: 4,
  mergedTaskIds: [],
  peopleIds: [],
  ...over,
});

const change = (
  by: number | null,
  tone: Delta['tone'] = 'flat',
  unit: Delta['unit'] = 'percent',
): Delta => ({
  unit,
  by,
  fromZero: by === null,
  direction: by === null || by > 0 ? 'up' : by < 0 ? 'down' : 'same',
  tone,
});

const UNCHANGED: HeadlineChanges = {
  spend: change(0),
  mergedPullRequests: change(0),
  mergeRate: change(0, 'flat', 'points'),
  costPerMerge: change(0),
  taskToMerge: change(0),
  actionsPerTask: change(0),
  activePeople: change(0),
};

const LINES = [
  partial<LineResponseDto>({
    id: 'line_1',
    key: 'delivery',
    name: 'Delivery',
    reactions: [],
    repositories: [],
    stations: [
      partial<StationResponseDto>({
        id: 'station_build',
        key: 'build',
        name: 'Implementation',
        position: 1,
        color: '#5c66d9',
        kind: 'work',
      }),
    ],
  }),
];

describe('the insights view in the address', () => {
  it('opens on the overview for the last 30 days', () => {
    expect(viewOf(new URLSearchParams())).toEqual({
      tab: 'overview',
      period: '30d',
      filter: {},
      page: 1,
    });
  });

  it('reads the tab, the period and the run filters, and keeps no page on the traces', () => {
    expect(
      viewOf(
        new URLSearchParams(
          'tab=traces&period=7d&stationId=station_build&outcome=failed&page=3',
        ),
      ),
    ).toEqual({
      tab: 'traces',
      period: '7d',
      filter: { stationId: 'station_build', outcome: 'failed' },
      page: 1,
    });
  });

  it('falls back on what it does not know', () => {
    expect(
      viewOf(new URLSearchParams('tab=nowhere&period=1y&outcome=exploded')),
    ).toEqual({ tab: 'overview', period: '30d', filter: {}, page: 1 });
  });

  it('reads the drill-down filters the runs endpoint takes, and drops bad ones', () => {
    expect(
      viewOf(new URLSearchParams('tab=traces&humanAction=held-as-wrong'))
        .filter,
    ).toEqual({ humanAction: 'held-as-wrong' });
    expect(
      viewOf(
        new URLSearchParams(
          'tab=traces&pullRequestState=merged&humanAction=sent-back&resolution=moved-on&asked=true&taskIds=a,b&model=~default&repository=none',
        ),
      ).filter,
    ).toEqual({
      pullRequestState: 'merged',
      humanAction: 'sent-back',
      resolution: 'moved-on',
      asked: 'true',
      taskIds: 'a,b',
      model: '~default',
      repository: 'none',
    });
    expect(
      viewOf(
        new URLSearchParams(
          'tab=traces&pullRequestState=lost&humanAction=shrugged&resolution=merged&asked=no',
        ),
      ).filter,
    ).toEqual({});
    expect(
      viewOf(new URLSearchParams('tab=traces&humanAction=held-as-wrong'))
        .filter,
    ).toEqual({ humanAction: 'held-as-wrong' });
    expect(
      viewOf(new URLSearchParams('tab=traces&humanAction=held')).filter,
    ).toEqual({});
    expect(
      viewOf(new URLSearchParams('tab=traces&humanAction=toString')).filter,
    ).toEqual({});
  });

  it('keeps run filters to the runs tab', () => {
    expect(
      viewOf(new URLSearchParams('tab=cost&stationId=station_build')).filter,
    ).toEqual({});
  });

  it('opens the overview for tabs Insights no longer has, keeping the period', () => {
    for (const gone of ['candidates', 'changes', 'flow', 'memory']) {
      const view = viewOf(
        new URLSearchParams(`tab=${gone}&period=7d&stationId=s&page=3`),
      );

      expect(view).toEqual({
        tab: 'overview',
        period: '7d',
        filter: {},
        page: 1,
      });
      expect(paramsOf(view)).toEqual({ period: '7d' });
    }
  });

  it('reads only the period on the Stations tab', () => {
    const view = viewOf(
      new URLSearchParams(
        'tab=stations&period=90d&stationId=station_build&outcome=failed&page=3',
      ),
    );

    expect(view).toEqual({
      tab: 'stations',
      period: '90d',
      filter: {},
      page: 1,
    });
    expect(paramsOf(view)).toEqual({ tab: 'stations', period: '90d' });
  });

  it('writes only what differs from the defaults', () => {
    expect(
      paramsOf({ tab: 'overview', period: '30d', filter: {}, page: 1 }),
    ).toEqual({});
    expect(
      insightsPath('acme', 'team_1', {
        tab: 'traces',
        period: '90d',
        filter: { day: '2026-09-30' },
        page: 1,
      }),
    ).toBe('/w/acme/team/team_1/insights?tab=traces&period=90d&day=2026-09-30');
  });

  it('reads the pull request filters on the pull requests tab, and drops bad ones', () => {
    expect(
      viewOf(
        new URLSearchParams(
          'tab=productivity&repository=acme/api&author=spotlight&type=fix&state=merged&week=2026-09-28&reverted=true&rounds=3%2B&page=2&stationId=s',
        ),
      ),
    ).toEqual({
      tab: 'productivity',
      period: '30d',
      filter: {
        repository: 'acme/api',
        author: 'spotlight',
        type: 'fix',
        state: 'merged',
        week: '2026-09-28',
        reverted: 'true',
        rounds: '3+',
      },
      page: 2,
    });
    expect(
      viewOf(
        new URLSearchParams(
          'tab=productivity&author=robots&type=epic&state=draft&week=monday&reverted=no&rounds=9',
        ),
      ).filter,
    ).toEqual({});
  });

  it('keeps pull request filters, so they survive a reload', () => {
    const view = {
      tab: 'productivity' as const,
      period: '90d' as const,
      filter: { author: 'people', repository: 'acme/api,acme/web' },
      page: 3,
    };

    expect(viewOf(new URLSearchParams(paramsOf(view)))).toEqual(view);
  });

  it('round-trips through the address', () => {
    const view = {
      tab: 'traces' as const,
      period: '7d' as const,
      filter: { model: 'opus', personId: 'user_1' },
      page: 1,
    };

    expect(viewOf(new URLSearchParams(paramsOf(view)))).toEqual(view);
  });
});

describe('shownDeltaOf', () => {
  it('shows a relative change as a signed percent, in the server’s tone', () => {
    expect(shownDeltaOf(change(0.2, 'good'))).toEqual({
      shown: '+20%',
      tone: 'good',
    });
    expect(shownDeltaOf(change(-0.5))).toEqual({ shown: '-50%', tone: 'flat' });
  });

  it('shows a rate’s change in points, to one decimal below a point', () => {
    expect(shownDeltaOf(change(0.05, 'good', 'points'))?.shown).toBe('+5 pts');
    expect(shownDeltaOf(change(-0.03, 'bad', 'points'))?.shown).toBe('−3 pts');
    expect(shownDeltaOf(change(0.004, 'good', 'points'))?.shown).toBe(
      '+0.4 pts',
    );
  });

  it('says no change, up from nothing, or nothing to compare', () => {
    expect(shownDeltaOf(change(0))).toEqual({
      shown: 'No change',
      tone: 'flat',
    });
    expect(shownDeltaOf(change(0, 'flat', 'points'))?.shown).toBe('No change');
    expect(shownDeltaOf(change(null, 'good'))).toEqual({
      shown: 'Up from 0',
      tone: 'good',
    });
    expect(shownDeltaOf(null)).toBeNull();
  });
});

describe('durations', () => {
  it('reads minutes, hours and days', () => {
    expect(formatDuration(90_000)).toBe('1m 30s');
    expect(formatDuration(2.5 * HOUR)).toBe('2h 30m');
    expect(formatDuration(11 * HOUR + 59.6 * 60_000)).toBe('12h');
    expect(formatDuration(7 * 24 * HOUR + 23.6 * HOUR)).toBe('8d');
    expect(formatDuration(51 * 60_000 + 52_000)).toBe('52m');
    expect(formatDuration(59.7 * 60_000)).toBe('1h');
    expect(formatDuration(50 * HOUR)).toBe('2d 2h');
  });

  it('names the slowest tenth of a spread where it is known', () => {
    expect(formatSlowest({ p50Ms: HOUR, p90Ms: 3 * HOUR, count: 4 })).toBe(
      'Slowest 10%: 3h',
    );
    expect(
      formatSlowest({ p50Ms: null, p90Ms: null, count: 0 }),
    ).toBeUndefined();
  });
});

describe('headlineTiles', () => {
  it('sets this period against the last and says where each number leads', () => {
    const tiles = headlineTiles(headline(), {
      ...UNCHANGED,
      spend: change(0.2),
      mergedPullRequests: change(1, 'good'),
      mergeRate: change(0.05, 'good', 'points'),
    });

    expect(tiles.map((tile) => [tile.label, tile.value])).toEqual([
      ['Spend', '$120.00'],
      ['PRs merged', '8'],
      ['Merge rate', '80%'],
      ['Cost per merged PR', '$15.00'],
      ['Task to merge', '1d 2h'],
      ['Actions per task', '3.0'],
      ['Active people', '4'],
    ]);
    expect(tiles[0]?.delta).toEqual({ shown: '+20%', tone: 'flat' });
    expect(tiles[1]?.delta).toEqual({ shown: '+100%', tone: 'good' });
    expect(tiles[2]?.delta).toEqual({ shown: '+5 pts', tone: 'good' });
    expect(tiles[0]?.drill).toEqual({ tab: 'traces' });
    expect(tiles[6]?.drill).toEqual({ tab: 'people' });
    expect(tiles[5]?.tooltip).toMatch(/actions? in all: what people did/);
  });

  it('says plainly when spend cannot be summed', () => {
    const [spend] = headlineTiles(headline({ spend: null }), {
      ...UNCHANGED,
      spend: null,
    });

    expect(spend.value).toBe('–');
    expect(spend.detail).toBe('No priced runs');
    expect(spend.delta).toBeNull();
  });

  it('says when spend could not be summed across currencies', () => {
    const [spend] = headlineTiles(
      headline({ spend: null, mixedCurrencies: true }),
      UNCHANGED,
    );

    expect(spend.detail).toBe('Prices in more than one currency');
  });

  it('drills from merged pull requests into the runs of the tasks with a pull request merged in the period, and not from the merge rate', () => {
    const tiles = headlineTiles(
      headline({ mergedTaskIds: ['task_1', 'task_2'] }),
      UNCHANGED,
    );
    const drillOf = (id: string) => tiles.find((each) => each.id === id)?.drill;

    expect(drillOf('merged')).toEqual({
      tab: 'traces',
      filter: { taskIds: 'task_1,task_2' },
    });
    expect(drillOf('merge-rate')).toBeUndefined();
  });

  it('offers no drill where there are too many merged tasks to name', () => {
    const many = Array.from({ length: 201 }, (_, at) => `task_${at}`);
    const tiles = headlineTiles(headline({ mergedTaskIds: many }), UNCHANGED);

    expect(tiles.find((each) => each.id === 'merged')?.drill).toBeUndefined();
  });
});

describe('station names', () => {
  it('names stations from the team’s lines, and says when one is gone', () => {
    const names = stationNamesOf(LINES);

    expect(formatStation(names, 'station_build')).toBe('Implementation');
    expect(names.get('station_build')?.lineName).toBe('Delivery');
    expect(formatStation(names, 'station_gone')).toBe('A removed station');
  });
});

describe('what to show for failures and signals', () => {
  it('names a task failure by source and code, and a run failure by its reason', () => {
    expect(
      formatTaskFailure({
        source: 'hook:notify',
        code: 'loop',
        occurrences: 3,
        maxInARow: 3,
        taskIds: [],
      }),
    ).toBe('hook:notify, loop');
    expect(formatRunFailure({ failure: null, runs: 2, runIds: [] })).toBe(
      'No reason given',
    );
  });

  it('sets a signal against the period before and all stations', () => {
    expect(
      formatSignal({
        signal: 'sent-back',
        now: 0.3,
        before: 0.1,
        team: 0.15,
        rose: true,
        trails: true,
        flaggedAbove: 0.15,
        currency: null,
      }),
    ).toBe('Sent back by a person 30% (was 10%, all stations 15%)');
    expect(
      formatSignal({
        signal: 'cost',
        now: 1.5,
        before: null,
        team: null,
        rose: false,
        trails: true,
        flaggedAbove: 1.2,
        currency: 'EUR',
      }),
    ).toBe('Cost per run 1.50 EUR');
  });
});

describe('cost', () => {
  const named = sliceNamer(stationNamesOf(LINES), [
    {
      id: 'claude-code',
      name: 'Claude Code',
      models: [],
      defaultModel: '',
      efforts: [],
    },
  ]);

  it('names slices, saying when the harness chose its own model or there was no repository', () => {
    expect(named('harness', 'claude-code')).toBe('Claude Code');
    expect(named('model', null)).toBe('Harness default');
    expect(named('repository', null)).toBe('No repository');
    expect(named('station', 'station_build')).toBe('Implementation');
  });

  it('names the spend of Agent chats as a row of its own, beside the stations', () => {
    expect(named('agent-chats', null)).toBe('Agent chats');
    expect(named('station', null)).toBe('A removed station');
    expect(
      sankeyOf(
        [
          { id: 'model:opus', kind: 'model', key: 'opus' },
          { id: 'agent-chats:', kind: 'agent-chats', key: null },
          { id: 'repository:', kind: 'repository', key: null },
        ],
        [
          { source: 'model:opus', target: 'agent-chats:', amount: 0.5 },
          { source: 'agent-chats:', target: 'repository:', amount: 0.5 },
        ],
        named,
      ).nodes.map((each) => each.name),
    ).toEqual(['opus', 'Agent chats', 'No repository']);
  });

  it('drills into runs by the slice, the harness default and no repository included', () => {
    expect(sliceFilter('station', 'station_build')).toEqual({
      stationId: 'station_build',
    });
    expect(sliceFilter('model', null)).toEqual({ model: '~default' });
    expect(sliceFilter('repository', null)).toEqual({ repository: 'none' });
    expect(sliceFilter('harness', null)).toBeNull();
  });

  it('names what a drilled-in filter narrows to', () => {
    expect(formatFilterValue('model', '~default')).toBe('Harness default');
    expect(formatFilterValue('repository', 'none')).toBe('No repository');
    expect(formatFilterValue('dismissedServer', 'none')).toBe('No server');
    expect(formatFilterValue('dismissedServer', 'linear')).toBe('linear');
    expect(formatFilterValue('taskIds', 'task_1,task_2')).toBe('2 tasks');
    expect(formatFilterValue('humanAction', 'sent-back')).toBe('Sent back');
    expect(formatFilterValue('resolution', 'failed')).toBe('Failed');
    expect(formatFilterValue('pullRequestState', 'merged')).toBe('All merged');
    expect(formatFilterValue('pullRequestState', 'closed')).toBe(
      'Not all merged',
    );
  });

  it('lays the flow out by index for a Sankey, dropping what does not connect', () => {
    expect(
      sankeyOf(
        [
          { id: 'm', kind: 'model', key: null },
          { id: 's', kind: 'station', key: 'station_build' },
        ],
        [
          { source: 'm', target: 's', amount: 4 },
          { source: 'm', target: 'gone', amount: 1 },
          { source: 's', target: 'm', amount: 0 },
        ],
        named,
      ),
    ).toEqual({
      nodes: [
        { name: 'Harness default', kind: 'model' },
        { name: 'Implementation', kind: 'station' },
      ],
      links: [{ source: 0, target: 1, value: 4 }],
    });
  });

  it('names the spend of models that tools called Tool models, in the flow and in the slices', () => {
    expect(
      sankeyOf(
        [
          { id: 't', kind: 'tool-models', key: null },
          { id: 's', kind: 'station', key: 'station_build' },
        ],
        [{ source: 't', target: 's', amount: 2 }],
        named,
      ).nodes[0],
    ).toEqual({ name: 'Tool models', kind: 'tool-models' });
    expect(named('tool-models', null)).toBe('Tool models');
    expect(named('model', null)).toBe('Harness default');
  });
});

describe('runs left out of the stations’ signals', () => {
  it('says how many runs no station counts, and why', () => {
    expect(
      leftOutNote([
        { cause: 'refused', runs: 2 },
        { cause: 'cancelled', runs: 1 },
      ]),
    ).toBe(
      'Not counted: 3 runs that stopped for reasons outside their station (2 refused before they started, 1 cancelled).',
    );
    expect(leftOutNote([{ cause: 'refused', runs: 3 }])).toBe(
      'Not counted: 3 runs refused before they started.',
    );
    expect(leftOutNote([{ cause: 'infrastructure', runs: 1 }])).toBe(
      'Not counted: 1 run lost to an infrastructure problem.',
    );
  });

  it('says nothing when every run counted', () => {
    expect(leftOutNote([])).toBeNull();
  });
});

describe('pages', () => {
  const page = (total: number, at: number) => ({ total, page: at, size: 50 });

  it('says which items a page shows', () => {
    expect(pageShownOf(page(120, 3), 'No pull requests')).toBe(
      '101–120 of 120',
    );
    expect(pageShownOf(page(0, 1), 'No pull requests')).toBe(
      'No pull requests',
    );
    expect(lastPageOf(page(120, 1))).toBe(3);
    expect(lastPageOf(page(0, 1))).toBe(1);
  });
});

const teamTally = (
  over: Partial<RunTallyResponseDto>,
): RunTallyResponseDto => ({
  runs: 10,
  cancelled: 0,
  failed: 2,
  failedRate: 0.2,
  stopped: 0,
  checksPassed: 0,
  checksFailed: 0,
  resolutions: { accepted: 4, sentBack: 0, movedOn: 0, failed: 2, other: 4 },
  resolutionShares: {
    accepted: 0.4,
    sentBack: 0,
    movedOn: 0,
    failed: 0.2,
    other: 0.4,
  },
  stationOutcomes: { succeeded: 4, cameBack: 0, noVerdict: 6 },
  successRate: 1,

  passed: 0,
  merged: 0,
  cost: { amount: 5, currency: 'USD' },
  unpriced: 0,
  mixedCurrencies: false,
  medianMs: 60_000,
  p90Ms: 120_000,
  ...over,
});

describe('tallyTiles', () => {
  it('shows each count with its own change, leaving out counts the server saw at zero in both periods', () => {
    const tiles = tallyTiles(
      teamTally({}),
      { accepted: true, sentBack: false, merged: false },
      {
        runsBefore: 8,
        runs: change(0.25),
        failed: change(-0.5, 'good'),
        resolutions: {
          accepted: change(0),
          sentBack: change(0),
          movedOn: change(0),
          failed: change(0),
          other: change(0),
        },
        successRate: null,
        merged: change(0),
        cost: change(0),
        median: change(0),
      },
      [],
    );

    expect(tiles.map((tile) => tile.label)).toEqual([
      'Runs',
      'Failed',
      'Station success',
      'Accepted',
      'Cost',
      'Median run',
    ]);
    expect(tiles[1]).toMatchObject({
      value: '2',
      detail: '20% of runs',
      delta: { tone: 'good' },
    });
    expect(tiles[2]).toMatchObject({ value: '100%', detail: '0 came back' });
    expect(tiles[3]?.drill).toEqual({
      tab: 'traces',
      filter: { resolution: 'accepted' },
    });
  });
});

describe('tallyTiles with no runs before', () => {
  it('says there were no runs before on every tile, rather than counting each up from 0', () => {
    const tiles = tallyTiles(
      teamTally({}),
      { accepted: true, sentBack: true, merged: true },
      {
        runsBefore: 0,
        runs: null,
        failed: null,
        resolutions: {
          accepted: null,
          sentBack: null,
          movedOn: null,
          failed: null,
          other: null,
        },
        successRate: null,
        merged: null,
        cost: null,
        median: null,
      },
      [],
    );

    expect(tiles.map((tile) => tile.delta?.shown)).toEqual(
      tiles.map(() => 'No runs before'),
    );
    expect(tiles.every((tile) => tile.delta?.tone === 'flat')).toBe(true);
  });

  it('still says a count went up from 0 when the period before had runs', () => {
    const [runs] = tallyTiles(
      teamTally({}),
      { accepted: false, sentBack: false, merged: false },
      {
        runsBefore: 4,
        runs: change(null),
        failed: null,
        resolutions: {
          accepted: null,
          sentBack: null,
          movedOn: null,
          failed: null,
          other: null,
        },
        successRate: null,
        merged: null,
        cost: null,
        median: null,
      },
      [],
    );

    expect(runs.delta?.shown).toBe('Up from 0');
  });

  it('says there were no runs before on every outcome, as the run tiles do', () => {
    const outcomes = outcomeChangesOf({
      runsBefore: 0,
      runs: null,
      failed: null,
      resolutions: {
        accepted: null,
        sentBack: null,
        movedOn: null,
        failed: null,
        other: null,
      },
      successRate: null,
      merged: null,
      cost: null,
      median: null,
    });

    expect(Object.values(outcomes).map((delta) => delta?.shown)).toEqual(
      Array.from({ length: 6 }, () => 'No runs before'),
    );
  });
});

describe('sankey layout', () => {
  const measure = (text: string) => text.length * 6;
  const LONG = 'usespotlightai/terraform-aws-spotlight-runner-daytona';
  const shown = {
    nodes: [
      { name: 'Harness default', kind: 'model' as const },
      { name: 'Coder', kind: 'station' as const },
      { name: LONG, kind: 'repository' as const },
      { name: 'a/b', kind: 'repository' as const },
    ],
    links: [
      { source: 0, target: 1, value: 19.18 },
      { source: 1, target: 2, value: 0.45 },
      { source: 1, target: 3, value: 0.1 },
    ],
  };

  it('fits the widest first-column label in the left margin', () => {
    const { left } = sankeyLayout(shown, 1400, measure, 560, 'USD');

    expect(left).toBeGreaterThanOrEqual(
      measure('Harness default') + measure('$19.18'),
    );
  });

  it('fits the widest last-column label and its amount in the right margin', () => {
    const { right } = sankeyLayout(shown, 1400, measure, 560, 'USD');

    expect(right).toBeGreaterThanOrEqual(measure(LONG) + measure('$0.45'));
  });

  it('leaves names whole on a wide card', () => {
    expect(sankeyLayout(shown, 1400, measure, 560, 'USD').names).toEqual([
      'Harness default',
      'Coder',
      LONG,
      'a/b',
    ]);
  });

  it('ellipsizes the long repository name on a narrow card and keeps room for the amount', () => {
    const layout = sankeyLayout(shown, 800, measure, 320, 'USD');
    const name = layout.names[2] ?? '';

    expect(layout.right).toBeLessThanOrEqual(320);
    expect(name.endsWith('…')).toBe(true);
    expect(measure(name) + measure('$0.45')).toBeLessThanOrEqual(layout.right);
    expect(layout.names[3]).toBe('a/b');
  });

  it('never leaves a non-positive diagram width', () => {
    const { left, right } = sankeyLayout(shown, 300, measure, 1000, 'USD');

    expect(300 - left - right).toBeGreaterThan(0);
  });
});
