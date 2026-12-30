import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TeamInsights } from '@/components/features/insights/TeamInsights';
import type {
  DayOutputResponseDto,
  InsightsPeriodResponseDto,
} from '@/lib/api';
import type {
  Headline,
  InsightsCost,
  InsightsOverview,
  InsightsPeriod,
} from '@/lib/insights';
import { htmlElement } from '@/test/elements';
import { partial } from '@/test/partial';

type Queried = {
  data: unknown;
  isPending: boolean;
  isFetching: boolean;
  errorUpdateCount: number;
  refetch: () => void;
};

const queried = (data: unknown): Queried => ({
  data,
  isPending: data === undefined,
  isFetching: false,
  errorUpdateCount: 0,
  refetch: vi.fn(),
});

const requested: { tab: string; period: InsightsPeriod }[] = [];
const answers: Record<string, Queried> = {};

const answering =
  (tab: string) => (_teamId: string, period: InsightsPeriod) => {
    requested.push({ tab, period });
    return answers[tab] ?? queried(undefined);
  };

vi.mock('@/hooks/api/usePrefetchInsightsTab', () => ({
  usePrefetchInsightsTab: () => () => undefined,
}));
vi.mock('@/hooks/api/useInsightsOverview', () => ({
  useInsightsOverview: (teamId: string, period: InsightsPeriod) =>
    answering('overview')(teamId, period),
}));
vi.mock('@/hooks/api/useInsightsCost', () => ({
  useInsightsCost: (teamId: string, period: InsightsPeriod) =>
    answering('cost')(teamId, period),
}));
vi.mock('@/hooks/api/useInsightsPeople', () => ({
  useInsightsPeople: (teamId: string, period: InsightsPeriod) =>
    answering('people')(teamId, period),
}));
vi.mock('@/hooks/api/useInsightsFlow', () => ({
  useInsightsFlow: (teamId: string, period: InsightsPeriod) =>
    answering('flow')(teamId, period),
}));
vi.mock('@/hooks/api/useInsightsPullRequests', () => ({
  useInsightsPullRequests: (teamId: string, period: InsightsPeriod) =>
    answering('pull-requests')(teamId, period),
}));
vi.mock('@/hooks/api/useInsightsShipping', () => ({
  useInsightsShipping: (teamId: string, period: InsightsPeriod) =>
    answering('shipping')(teamId, period),
}));
vi.mock('@/hooks/api/useInsightsStations', () => ({
  useInsightsStations: (teamId: string, period: InsightsPeriod) =>
    answering('stations')(teamId, period),
}));
vi.mock('@/hooks/api/useInsightsChanges', () => ({
  useInsightsChanges: (teamId: string, period: InsightsPeriod) =>
    answering('changes')(teamId, period),
}));
vi.mock('@/hooks/api/useInsightsAgentConfigs', () => ({
  useInsightsAgentConfigs: (teamId: string, period: InsightsPeriod) =>
    answering('agent-configs')(teamId, period),
}));
vi.mock('@/hooks/api/useInsightsCandidates', () => ({
  useInsightsCandidates: (teamId: string, period: InsightsPeriod) =>
    answering('candidates')(teamId, period),
}));
vi.mock('@/hooks/api/useInsightsTools', () => ({
  useInsightsTools: (teamId: string, period: InsightsPeriod) =>
    answering('tools')(teamId, period),
}));
vi.mock('@/hooks/api/useInsightsMemory', () => ({
  useInsightsMemory: (teamId: string, period: InsightsPeriod) =>
    answering('memory')(teamId, period),
}));
vi.mock('@/hooks/api/useInsightsRuns', () => ({
  useInsightsRuns: (teamId: string, period: InsightsPeriod) =>
    answering('runs')(teamId, period),
}));
vi.mock('@/hooks/api/useInsightsPullRequestList', () => ({
  useInsightsPullRequestList: () => queried(undefined),
}));
vi.mock('@/hooks/api/useConfigOrigins', () => ({
  useConfigOrigins: () => ({ origins: [], failed: false, retry: vi.fn() }),
}));
vi.mock('@/hooks/api/useStationInsights', () => ({
  useStationInsights: () => queried(undefined),
}));
vi.mock('@/hooks/api/useStation', () => ({
  useStation: () => ({ station: undefined }),
}));
vi.mock('@/components/features/trace/list/TraceList', () => ({
  TraceList: ({ range }: { range: string }) => <p>Traces over {range}</p>,
}));
vi.mock('@/hooks/api/useInsightsTraces', () => ({
  useInsightsTraces: () => queried(undefined),
}));
vi.mock('@/hooks/api/useHarnesses', () => ({
  useHarnesses: () => ({ data: [] }),
}));
vi.mock('@/hooks/api/useLines', () => ({
  useLines: () => ({
    data: [
      {
        id: 'line_1',
        key: 'delivery',
        name: 'Delivery',
        reactions: [],
        repositories: [],
        stations: [
          {
            id: 'station_build',
            key: 'build',
            name: 'Implementation',
            position: 1,
            color: '#5c66d9',
            kind: 'work',
          },
        ],
      },
    ],
  }),
}));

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

const OVERVIEW = partial<InsightsOverview>({
  period: partial<InsightsPeriodResponseDto>({ name: '7d' }),
  headline: headline(),
  changes: {
    spend: null,
    mergedPullRequests: {
      unit: 'percent',
      by: 1,
      fromZero: false,
      direction: 'up',
      tone: 'good',
    },
    mergeRate: null,
    costPerMerge: null,
    taskToMerge: null,
    actionsPerTask: null,
    activePeople: null,
  },
  output: [
    partial<DayOutputResponseDto>({
      day: '2026-09-30',
      runs: 5,
      spend: { amount: 4.2, currency: 'USD' },
      merged: 1,
      mergedTaskIds: [],
      changes: [],
    }),
  ],
  outputCurrency: 'USD',
  outputMixedCurrencies: false,
  spendByPurpose: [
    { purpose: 'task-runs', amount: 60, share: 0.5, runs: 40 },
    { purpose: 'change-review', amount: 45, share: 0.375, runs: 60 },
    { purpose: 'judging', amount: 15, share: 0.125, runs: 20 },
  ],
  worthImproving: [
    {
      lineId: 'line_1',
      stationId: 'station_build',
      runs: 12,
      timedOut: 0,
      signals: [
        {
          signal: 'sent-back',
          now: 0.3,
          before: 0.1,
          team: 0.15,
          rose: true,
          trails: true,
          flaggedAbove: 0.15,
          currency: null,
        },
      ],
      worstBy: 3,
      mixedCurrencies: false,
    },
  ],
  leftOut: [],
  people: [],
});

const MIXED_COST = partial<InsightsCost>({
  period: partial<InsightsPeriodResponseDto>({ name: '30d' }),
  cost: {
    spend: null,
    runSpend: null,
    byPurpose: [],
    meteredSpend: null,
    unpriced: 0,
    byHarness: [],
    byModel: [],
    byStation: [],
    byRepository: [],
    mixedCurrencies: false,
    nodes: [],
    links: [],
    cache: { input: null, cacheRead: null, cacheWrite: null, cacheRate: null },
    cacheByStation: [],
  },
  spendChange: null,
});

function Address() {
  const location = useLocation();
  return <output aria-label="Address">{location.search}</output>;
}

const showing = (search = '') =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[`/w/acme/team/team_1/insights${search}`]}>
        <Routes>
          <Route
            path="/w/:slug/team/:teamId/insights"
            element={
              <>
                <TeamInsights slug="acme" teamId="team_1" />
                <Address />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

const address = () => screen.getByRole('status', { name: 'Address' });

const tabs = () => screen.getByRole('navigation', { name: 'Insights' });

const tabsRequested = () => [...new Set(requested.map((each) => each.tab))];

const sections = () =>
  [...document.querySelectorAll('[data-slot="insights-section"] > h2')].map(
    (heading) => heading.textContent,
  );

beforeEach(() => {
  requested.length = 0;
  for (const tab of Object.keys(answers)) {
    delete answers[tab];
  }
  answers.overview = queried(OVERVIEW);
});

describe('TeamInsights', () => {
  it('opens the tab and period the address names', () => {
    showing('?tab=cost&period=7d');

    expect(
      screen.getByRole('link', { name: 'Cost', current: 'page' }),
    ).toBeInTheDocument();
    expect(requested).toContainEqual({ tab: 'cost', period: '7d' });
    expect(requested.some((each) => each.tab === 'overview')).toBe(false);
  });

  it('lists the eight tabs, Overview first', () => {
    showing();

    expect(
      within(tabs())
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual([
      'Overview',
      'Cost',
      'People',
      'Productivity',
      'Stations',
      'Tools and skills',
      'Patterns',
      'Traces',
    ]);
    expect(
      within(tabs()).getByRole('link', { name: 'Overview', current: 'page' }),
    ).toBeInTheDocument();
  });

  it('opens the overview where the address names a tab Insights no longer has', () => {
    showing('?tab=candidates&period=90d');

    expect(
      within(tabs()).getByRole('link', { name: 'Overview', current: 'page' }),
    ).toBeInTheDocument();
    expect(requested).toEqual([{ tab: 'overview', period: '90d' }]);
  });

  it('shows runs at each station, config changes and candidates on the Stations tab, all over the period', () => {
    showing('?tab=stations&period=90d');

    expect(sections()).toEqual(['Runs', 'Config changes', 'Candidates']);
    expect(requested).toEqual(
      expect.arrayContaining([
        { tab: 'stations', period: '90d' },
        { tab: 'changes', period: '90d' },
        { tab: 'candidates', period: '90d' },
      ]),
    );
    expect(
      screen.getByRole('status', { name: 'Loading stations' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('status', { name: 'Loading changes' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('status', { name: 'Loading candidates' }),
    ).toBeInTheDocument();
  });

  it('shows every station even where the address names one', () => {
    showing('?tab=stations&stationId=station_build');

    expect(
      within(tabs()).getByRole('link', { name: 'Stations', current: 'page' }),
    ).toBeInTheDocument();
    expect(sections()).toEqual(['Runs', 'Config changes', 'Candidates']);
    expect(tabsRequested()).toEqual([
      'stations',
      'changes',
      'agent-configs',
      'candidates',
    ]);
  });

  it('shows where work waits, what the agents ship and the pull requests on the Productivity tab', () => {
    showing('?tab=productivity&period=7d');

    expect(sections()).toEqual([
      'Where work waits',
      'Agent delivery',
      'Review and approval',
      'Pull requests',
    ]);
    expect(requested).toEqual(
      expect.arrayContaining([
        { tab: 'flow', period: '7d' },
        { tab: 'shipping', period: '7d' },
        { tab: 'pull-requests', period: '7d' },
      ]),
    );
    expect(
      screen.getByRole('status', { name: 'Loading agent delivery' }),
    ).toBeInTheDocument();
  });

  it('shows skills, tools and memory on the Tools and skills tab', () => {
    showing('?tab=tools&period=7d');

    expect(sections()).toEqual(['Skills', 'MCP servers', 'Memory']);
    expect(requested).toEqual(
      expect.arrayContaining([
        { tab: 'tools', period: '7d' },
        { tab: 'memory', period: '7d' },
      ]),
    );
    expect(
      screen.getByRole('status', { name: 'Loading tools' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('status', { name: 'Loading memory' }),
    ).toBeInTheDocument();
  });

  it('lists the team’s traces over the period, as a tab of their own', () => {
    showing('?tab=traces&period=7d');

    expect(screen.getByRole('link', { name: 'Traces' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByText('Traces over 7d')).toBeInTheDocument();
  });

  it('keeps the period when moving between tabs', async () => {
    showing('?period=7d');

    await userEvent.click(
      within(tabs()).getByRole('link', { name: 'Stations' }),
    );

    expect(address()).toHaveTextContent('?tab=stations&period=7d');
    expect(requested).toContainEqual({ tab: 'stations', period: '7d' });
  });

  it('keeps the period but drops the filters and page when moving to another tab', () => {
    showing('?tab=productivity&period=90d&state=merged&page=2');

    expect(
      within(tabs()).getByRole('link', { name: 'Traces' }),
    ).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/insights?tab=traces&period=90d',
    );
    expect(
      within(tabs()).getByRole('link', { name: 'Overview' }),
    ).toHaveAttribute('href', '/w/acme/team/team_1/insights?period=90d');
  });

  it('sets this period’s headline against the last', () => {
    showing();

    const tiles = screen.getByLabelText('Headline numbers');
    const merged = htmlElement(
      within(tiles)
        .getByText('PRs merged')
        .closest('[data-slot="insights-tile"]'),
    );

    expect(merged).toHaveTextContent('8');
    const delta = merged.querySelector('[data-slot="delta"]');
    expect(delta).toHaveTextContent('+100%');
    expect(delta).toHaveAttribute('data-tone', 'good');
  });

  it('counts every run the team paid for in the spend, and says what it paid for', () => {
    showing();

    const spend = htmlElement(
      within(screen.getByLabelText('Headline numbers'))
        .getByText('Spend')
        .closest('[data-slot="insights-tile"]'),
    );
    const purposes = screen.getByRole('list', {
      name: 'Spending by activity',
    });

    expect(spend).toHaveTextContent('Over 120 runs');
    expect(
      within(purposes)
        .getAllByRole('listitem')
        .map((row) => row.textContent),
    ).toEqual([
      expect.stringContaining('Task runs'),
      expect.stringContaining('Change stacks and review'),
      expect.stringContaining('Judging'),
    ]);
    expect(within(purposes).getByText('$45.00')).toBeInTheDocument();
  });

  it('drills from each headline number into the tab behind it, keeping the period', () => {
    showing('?period=90d');

    expect(screen.getByRole('link', { name: '$120.00' })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/insights?tab=traces&period=90d',
    );
    expect(screen.getByRole('link', { name: '4' })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/insights?tab=people&period=90d',
    );
  });

  it('leads a station worth improving to its page, its runs and the agent', () => {
    showing();

    const station = screen.getByRole('list', {
      name: 'Stations worth improving',
    });

    expect(
      within(station).getByRole('link', { name: 'Implementation' }),
    ).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/lines/line_1/stations/station_build',
    );
    expect(
      within(station).getByRole('link', { name: '12 runs' }),
    ).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/insights?tab=traces&stationId=station_build',
    );
    expect(
      within(station).getByRole('link', { name: 'Ask the agent' }),
    ).toHaveAttribute('href', '/w/acme/team/team_1/agent');
    const signal = within(station).getByRole('img', {
      name: 'Sent back by a person 30% (was 10%, all stations 15%)',
    });
    expect(signal.closest('li')).not.toHaveAttribute('role');
    expect(
      within(signal.closest('ul') ?? station).getAllByRole('listitem').length,
    ).toBeGreaterThan(0);
  });

  it('names the runs of a station worth improving that timed out, as run failures', () => {
    answers.overview = queried({
      ...OVERVIEW,
      worthImproving: OVERVIEW.worthImproving.map((each) => ({
        ...each,
        timedOut: 2,
      })),
    });

    showing();

    expect(
      screen.getByRole('list', { name: 'Stations worth improving' }),
    ).toHaveTextContent('2 runs timed out. Timeouts count as failures.');
  });

  it('says which runs no station’s signals count, so a problem outside the stations stays in sight', () => {
    answers.overview = queried({
      ...OVERVIEW,
      worthImproving: [],
      leftOut: [{ cause: 'refused', runs: 3 }],
    });

    showing();

    const card = screen.getByRole('region', {
      name: 'Stations worth improving',
    });

    expect(card).toHaveTextContent('All stations are healthy');
    expect(card).toHaveTextContent('Excluded 3 runs rejected before starting.');
  });

  it('says nothing of runs left out when every run counted', () => {
    showing();

    expect(screen.queryByText(/Not counted/)).not.toBeInTheDocument();
  });

  it('keeps the shape of the overview while it loads', () => {
    answers.overview = queried(undefined);

    showing();

    expect(
      screen.getByRole('status', { name: 'Loading overview' }),
    ).toBeInTheDocument();
  });

  it('says the overview could not be loaded, and tries again', async () => {
    const failing = {
      ...queried(undefined),
      isPending: true,
      errorUpdateCount: 1,
    };
    answers.overview = failing;

    showing();

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Couldn’t load the overview.',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(failing.refetch).toHaveBeenCalled();
  });

  it('says there were no runs in the period, and offers the board', () => {
    answers.overview = queried({
      ...OVERVIEW,
      headline: headline({ runs: 0, mergedPullRequests: 0 }),
    });

    showing();

    expect(screen.getByText('No runs')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create a task' })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/lines/line_1',
    );
  });

  it('says plainly why there is no spend to break down', () => {
    answers.cost = queried({
      ...MIXED_COST,
      cost: { ...MIXED_COST.cost, mixedCurrencies: true },
    });

    showing('?tab=cost');

    expect(screen.getByText('Multiple currencies')).toBeInTheDocument();
  });

  it('leaves daily spend out of the overview, saying why, when the period’s prices came in more than one currency', () => {
    answers.overview = queried({
      ...OVERVIEW,
      outputCurrency: null,
      outputMixedCurrencies: true,
    });

    showing();

    expect(
      screen.getByText(
        'Merged pull requests per day. Spend not shown. Multiple currencies.',
      ),
    ).toBeInTheDocument();
  });

  it('shows what tools spent on models apart, only where they spent any', () => {
    answers.cost = queried({
      ...MIXED_COST,
      cost: {
        ...MIXED_COST.cost,
        spend: { amount: 78, currency: 'USD' },
        meteredSpend: { amount: 4.2, currency: 'USD' },
      },
    });

    showing('?tab=cost');

    expect(screen.getByText('Tool models')).toBeInTheDocument();
    expect(screen.getByText('$4.20')).toBeInTheDocument();
  });

  it('leaves tool models out where no tool spent on a model', () => {
    answers.cost = queried({
      ...MIXED_COST,
      cost: {
        ...MIXED_COST.cost,
        spend: { amount: 78, currency: 'USD' },
        meteredSpend: { amount: 0, currency: 'USD' },
      },
    });

    showing('?tab=cost');

    expect(screen.queryByText('Tool models')).toBeNull();
  });

  it('says when nothing in the period was priced', () => {
    answers.cost = queried({
      ...MIXED_COST,
      cost: { ...MIXED_COST.cost, unpriced: 3 },
    });

    showing('?tab=cost');

    expect(screen.getByText('No priced runs')).toBeInTheDocument();
  });

  it('splits the spend by repository on request, keeping every row inside the scroll container', async () => {
    const user = userEvent.setup();
    const byRepository = Array.from({ length: 12 }, (_, at) => ({
      kind: 'repository' as const,
      key: `acme/repo-${at}`,
      amount: 12 - at,
      share: (12 - at) / 78,
      runs: at + 1,
      traced: true,
    }));
    answers.cost = queried({
      ...MIXED_COST,
      cost: {
        ...MIXED_COST.cost,
        spend: { amount: 78, currency: 'USD' },
        byRepository,
      },
    });

    showing('?tab=cost');
    await user.click(screen.getByRole('button', { name: 'Repository' }));

    const legend = screen.getByRole('list', { name: 'Spend by repository' });
    expect(legend.closest('[data-slot="scroll-area"]')).not.toBeNull();
    expect(within(legend).getAllByRole('listitem')).toHaveLength(12);
  });

  it('keeps a single repository inside the scroll container', async () => {
    const user = userEvent.setup();
    answers.cost = queried({
      ...MIXED_COST,
      cost: {
        ...MIXED_COST.cost,
        spend: { amount: 5, currency: 'USD' },
        byRepository: [
          {
            kind: 'repository',
            key: 'acme/only',
            amount: 5,
            share: 1,
            runs: 1,
            traced: true,
          },
        ],
      },
    });

    showing('?tab=cost');
    await user.click(screen.getByRole('button', { name: 'Repository' }));

    const legend = screen.getByRole('list', { name: 'Spend by repository' });
    expect(legend.closest('[data-slot="scroll-area"]')).not.toBeNull();
    expect(within(legend).getAllByRole('listitem')).toHaveLength(1);
  });

  it('links a station’s spend to its runs, and not the Agent chats’, which Traces does not list', async () => {
    const user = userEvent.setup();
    answers.cost = queried({
      ...MIXED_COST,
      cost: {
        ...MIXED_COST.cost,
        spend: { amount: 5, currency: 'USD' },
        byStation: [
          {
            kind: 'station',
            key: 'station_build',
            amount: 4,
            share: 0.8,
            runs: 4,
            traced: true,
          },
          {
            kind: 'agent-chats',
            key: null,
            amount: 1,
            share: 0.2,
            runs: 2,
            traced: false,
          },
        ],
      },
    });

    showing('?tab=cost');
    await user.click(screen.getByRole('button', { name: 'Station' }));

    const slices = screen.getByRole('list', { name: 'Spend by station' });
    expect(
      within(slices).getByRole('link', { name: 'Implementation' }),
    ).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/insights?tab=traces&stationId=station_build',
    );
    expect(within(slices).getByText('Agent chats')).toBeInTheDocument();
    expect(
      within(slices).queryByRole('link', { name: 'Agent chats' }),
    ).not.toBeInTheDocument();
  });

  it('reads cache share as not reported where it is unknown', () => {
    answers.cost = queried({
      ...MIXED_COST,
      cost: {
        ...MIXED_COST.cost,
        unpriced: 3,
        cacheByStation: [
          {
            stationId: 'station_build',
            input: 100,
            cacheRead: 300,
            cacheWrite: null,
            cacheRate: 0.75,
          },
        ],
      },
    });

    showing('?tab=cost');

    const tile = within(screen.getByLabelText('Spend'))
      .getByText('Cache share')
      .closest('[data-slot="insights-tile"]');
    expect(tile).toHaveTextContent('not reported');
    expect(
      within(
        screen.getByRole('list', { name: 'Cache share by station' }),
      ).getAllByRole('listitem')[0],
    ).toHaveTextContent(
      'ImplementationCache share75%Cache read300Cache writenot reportedInput100',
    );
  });

  const people = {
    period: { name: '30d' },
    load: {
      asks: 4,
      tasks: 2,
      asksPerTask: 2,
      toAnswer: { p50Ms: 60_000, p90Ms: 60_000, count: 4 },
      unanswered: 0,
      sentBack: 1,
      sentBackRate: 0.5,
      dismissed: 1,
      askedTaskIds: [],
      dismissedTaskIds: ['task_9'],
    },
    loadChanges: {
      asksPerTask: null,
      toAnswer: null,
      sentBackRate: null,
      dismissed: null,
    },
    agentAnswers: {
      answered: 12,
      passedOn: 3,
      corrected: 1,
      handledShare: 0.75,
      reasons: {
        tooLate: 2,
        runFailed: 1,
        saidNothing: 1,
        atCeiling: 1,
        paused: 4,
        agentGone: 0,
        stopped: 0,
        needsAPerson: 0,
        mayNotAnswer: 2,
        notKnown: 6,
      },
    },
    adoption: {
      activeCount: 1,
      activeChange: null,
      newAdopterCount: 0,
      weeklyCount: 0,
      monthlyCount: 0,
      stickiness: null,
      people: [],
    },
  };

  it('drills from people’s load into the runs that asked them', () => {
    answers.people = queried(people);

    showing('?tab=people');

    expect(screen.getByText('Conversations per task')).toBeInTheDocument();
    expect(screen.queryByText('Asks per task')).not.toBeInTheDocument();
    expect(screen.getByText('Handled by agents')).toBeInTheDocument();
    expect(screen.getByText('75%')).toBeInTheDocument();
    expect(screen.getByText('12 answered, 3 passed on')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '2.0' })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/insights?tab=traces&asked=true',
    );
    expect(screen.getByRole('link', { name: '50%' })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/insights?tab=traces&resolution=sent-back',
    );
    expect(screen.getByRole('link', { name: '1' })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/insights?tab=traces&taskIds=task_9',
    );
  });

  it('says why people got the questions that agents did not handle, and only what happened', () => {
    answers.people = queried(people);

    showing('?tab=people');

    expect(
      screen.getByRole('img', {
        description:
          'Share of questions from stations that agents answered or passed on to your team. Only late or missing answers, failed runs and a reached monthly ceiling lower it. Corrected by your team: 1. Too late: 2. Agent’s run failed: 1. Agent’s run ended without an answer: 1. At the monthly ceiling (raise it): 1. Agent paused (resume it): 4. Agent had read text from outside your team: 2. Reason not known: 6.',
      }),
    ).toBeInTheDocument();
  });

  it('shows no share while agents had no question', () => {
    answers.people = queried({
      ...people,
      agentAnswers: {
        ...people.agentAnswers,
        answered: 0,
        passedOn: 0,
        handledShare: null,
      },
    });

    showing('?tab=people');

    expect(screen.getByText('0 answered, 0 passed on')).toBeInTheDocument();
    expect(screen.queryByText('0%')).not.toBeInTheDocument();
  });

  it('shows what agents answered from an old server, which gives no reasons', () => {
    const { answered, passedOn, corrected } = people.agentAnswers;

    for (const old of [
      { answered, passedOn, corrected },
      { answered, passedOn, corrected, reasons: null, handledShare: null },
    ]) {
      answers.people = queried({ ...people, agentAnswers: old });

      const { unmount } = showing('?tab=people');

      expect(screen.getByText('Answered by agents')).toBeInTheDocument();
      expect(screen.getByText('3 passed on, 1 corrected')).toBeInTheDocument();
      expect(screen.queryByText('Handled by agents')).not.toBeInTheDocument();
      unmount();
    }
  });

  it('shows people’s load from an old server, which does not say what agents answered', () => {
    const { agentAnswers: _unknown, ...old } = people;

    for (const data of [old, { ...old, agentAnswers: null }]) {
      answers.people = queried(data);

      const { unmount } = showing('?tab=people');

      expect(screen.getByText('Conversations per task')).toBeInTheDocument();
      expect(screen.queryByText('Answered by agents')).not.toBeInTheDocument();
      expect(screen.queryByText('Handled by agents')).not.toBeInTheDocument();
      unmount();
    }
  });
});
