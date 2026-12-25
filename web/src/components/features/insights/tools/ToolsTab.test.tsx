import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ToolsTab } from '@/components/features/insights/tools/ToolsTab';
import type {
  InsightsPeriodResponseDto,
  LineResponseDto,
  SkillWeekResponseDto,
  StationResponseDto,
} from '@/lib/api';
import { stationNamesOf } from '@/lib/insights';
import type { InsightsTools } from '@/lib/insights-tools';
import { htmlElement } from '@/test/elements';
import { partial } from '@/test/partial';

type Queried = {
  data: unknown;
  isPending: boolean;
  isFetching: boolean;
  errorUpdateCount: number;
  refetch: () => void;
};

const queried = (data: unknown, errorUpdateCount = 0): Queried => ({
  data,
  isPending: data === undefined && errorUpdateCount === 0,
  isFetching: false,
  errorUpdateCount,
  refetch: vi.fn(),
});

const answer: { tools: Queried } = { tools: queried(undefined) };

vi.mock('@/hooks/api/useInsightsTools', () => ({
  useInsightsTools: () => answer.tools,
}));
const lines: { data: unknown[] } = { data: [] };

vi.mock('@/hooks/api/useLines', () => ({ useLines: () => lines }));

const LINES = [
  partial<LineResponseDto>({
    id: 'line_1',
    key: 'delivery',
    name: 'Delivery',
    repositories: [],
    reactions: [],
    stations: [
      partial<StationResponseDto>({
        id: 'station_impl',
        key: 'implement',
        name: 'Implement',
      }),
    ],
  }),
];

const TOOLS = partial<InsightsTools>({
  period: partial<InsightsPeriodResponseDto>({ name: '30d' }),
  weeks: ['2026-09-21', '2026-09-28'],
  runs: 12,
  trendRule: { recentWeeks: 2, minRuns: 5, shiftPoints: 20 },
  skills: [
    {
      key: 'our-migrations',
      defined: true,
      enabled: 8,
      used: 5,
      usedRate: 5 / 12,
      weeks: [
        {
          week: '2026-09-21',
          runs: 6,
          enabled: 4,
          used: 1,
          usedRate: 1 / 6,
          partial: false,
        },
        {
          week: '2026-09-28',
          runs: 6,
          enabled: 4,
          used: 4,
          usedRate: 4 / 6,
          partial: true,
        },
      ],
      trend: 'rising',
      stations: [
        {
          lineId: 'line_1',
          stationId: 'station_impl',
          runs: 10,
          enabled: 8,
          used: 5,
          usedRate: 0.5,
          trend: 'rising',
        },
      ],
    },
    {
      key: 'borrowed',
      defined: false,
      enabled: 0,
      used: 1,
      usedRate: 1 / 12,
      weeks: [
        partial<SkillWeekResponseDto>({
          week: '2026-09-21',
          runs: 6,
          enabled: 0,
          used: 0,
          usedRate: 0,
        }),
        partial<SkillWeekResponseDto>({
          week: '2026-09-28',
          runs: 6,
          enabled: 0,
          used: 1,
          usedRate: 1 / 6,
        }),
      ],
      trend: null,
      stations: [],
    },
  ],
  unused: ['incident-runbook'],
  servers: [
    {
      server: 'linear',
      runs: 4,
      calls: 10,
      callsPerRun: 2.5,
      p50Ms: 420,
      p95Ms: 2_100,
      failedCalls: 1,
      errorRate: 0.1,
      failingRuns: 1,
      failingRunRate: 0.25,
      dismissed: 2,
      dismissedRate: 0.5,
    },
  ],
  dismissals: [
    { tool: 'create_issue', server: 'linear', dismissed: 2 },
    { tool: 'github.merge', server: null, dismissed: 1 },
  ],
});

const EMPTY = partial<InsightsTools>({
  ...TOOLS,
  skills: [],
  unused: [],
  servers: [],
  dismissals: [],
});

const showing = (search = '?tab=tools') =>
  render(
    <MemoryRouter initialEntries={[`/w/acme/team/team_1/insights${search}`]}>
      <Routes>
        <Route
          path="/w/:slug/team/:teamId/insights"
          element={
            <ToolsTab
              slug="acme"
              teamId="team_1"
              period="30d"
              names={stationNamesOf(LINES)}
            />
          }
        />
      </Routes>
    </MemoryRouter>,
  );

const RUNS = '/w/acme/team/team_1/insights?tab=traces';

beforeEach(() => {
  answer.tools = queried(TOOLS);
  lines.data = LINES;
});

describe('the skills and tools of the Tools and skills tab', () => {
  it('shows a faithful skeleton while it loads', () => {
    answer.tools = queried(undefined);

    showing();

    expect(
      screen.getByRole('status', { name: 'Loading tools' }),
    ).toBeInTheDocument();
  });

  it('offers to try again where it could not load', async () => {
    answer.tools = queried(undefined, 1);

    showing();

    await userEvent.click(screen.getByRole('button', { name: /try again/i }));

    expect(answer.tools.refetch).toHaveBeenCalled();
  });

  it('leads to creating a task where no run ran', () => {
    answer.tools = queried({ ...EMPTY, runs: 0 });

    showing();

    expect(screen.getByText('No runs in this period')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create a task' })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/lines/line_1',
    );
  });

  it('cannot create a task where the team has no line', () => {
    answer.tools = queried({ ...EMPTY, runs: 0 });
    lines.data = [];

    showing();

    expect(
      screen.getByRole('button', { name: 'Create a task' }),
    ).toBeDisabled();
  });

  it('leads to the team’s skills where runs used no skill or server', () => {
    answer.tools = queried(EMPTY);

    showing();

    expect(
      screen.getByRole('link', { name: 'See the team’s skills' }),
    ).toHaveAttribute('href', '/w/acme/settings/team/team_1/skills');
  });

  it('shows the MCP servers empty state with an aria-hidden logo and no action', () => {
    answer.tools = queried({ ...TOOLS, servers: [], dismissals: [] });

    showing();

    const title = screen.getByText('No MCP servers called');
    const card = htmlElement(title.closest('.max-w-xs'));
    expect(card.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(within(card).queryByRole('link')).toBeNull();
    expect(within(card).queryByRole('button')).toBeNull();
    expect(
      screen.queryByText('No run called an MCP server in this period.'),
    ).toBeNull();
  });

  it('hides the MCP servers empty state when a server was called', () => {
    answer.tools = queried({ ...TOOLS, dismissals: [] });

    showing();

    expect(screen.queryByText('No MCP servers called')).toBeNull();
  });

  const skillRow = (key: string) =>
    htmlElement(
      screen
        .getByText(key, { selector: 'a, span' })
        .closest('[data-slot="nested-group"]'),
    );

  it('lists each skill in one table, ending its weekly line with the latest share in the trend’s colour', () => {
    showing();

    const table = screen.getByRole('list', { name: 'Skill use' });

    expect(
      within(table).getAllByRole('button', { name: /^Collapse / }),
    ).toHaveLength(2);
    expect(
      skillRow('our-migrations').querySelector('[data-slot="skill-trend"]'),
    ).toHaveAttribute('data-trend', 'rising');
    expect(skillRow('our-migrations')).toHaveTextContent(
      'Runs12Runs with skill enabled8Runs read5',
    );
    expect(skillRow('borrowed')).toHaveTextContent(
      'Runs with skill enabledNot enabled',
    );
    expect(
      [
        ...skillRow('our-migrations').querySelectorAll(
          '[data-slot="skill-weeks-chart"] [data-partial]',
        ),
      ].length,
    ).toBe(1);
  });

  it('links a defined skill to its page under the team’s skills, and opens the runs behind its numbers', () => {
    showing();

    const migrations = skillRow('our-migrations');

    expect(
      within(migrations).getByRole('link', { name: 'our-migrations' }),
    ).toHaveAttribute(
      'href',
      '/w/acme/settings/team/team_1/skills#skill-our-migrations',
    );
    expect(
      within(skillRow('borrowed')).queryByRole('link', { name: 'borrowed' }),
    ).toBeNull();
    expect(within(migrations).getByRole('link', { name: '5' })).toHaveAttribute(
      'href',
      `${RUNS}&skillUsed=our-migrations`,
    );
    expect(within(migrations).getByRole('link', { name: '8' })).toHaveAttribute(
      'href',
      `${RUNS}&skillEnabled=our-migrations`,
    );
  });

  it('names the stations that read a skill, each opening its runs there', () => {
    showing('?tab=tools&period=7d');

    const stations = screen.getByRole('list', {
      name: 'Stations using our-migrations',
    });
    const station = within(stations).getByRole('link', { name: 'Implement' });

    expect(station).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/insights?tab=traces&period=7d&stationId=station_impl&skillUsed=our-migrations',
    );
    expect(station.closest('li')).toHaveTextContent(
      'Runs10Runs with skill enabled8Runs read550%',
    );
    expect(
      screen.queryByRole('list', { name: 'Stations using borrowed' }),
    ).toBeNull();
  });

  it('leaves out skills, unused skills and dismissals where there are none', () => {
    answer.tools = queried({ ...EMPTY, servers: TOOLS.servers });

    showing();

    expect(screen.queryByRole('list', { name: 'Skill use' })).toBeNull();
    expect(screen.queryByRole('list', { name: 'Unused skills' })).toBeNull();
    expect(
      screen.queryByRole('list', { name: 'Dismissed approvals per tool' }),
    ).toBeNull();
    expect(
      screen.getByRole('list', { name: 'MCP server performance' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('lists defined skills no run read', () => {
    showing();

    expect(
      within(screen.getByRole('list', { name: 'Unused skills' })).getByRole(
        'link',
        { name: 'incident-runbook' },
      ),
    ).toHaveAttribute(
      'href',
      '/w/acme/settings/team/team_1/skills#skill-incident-runbook',
    );
  });

  it('shows each MCP server’s runs, calls per run, latency, error rate and failing runs, each opening its runs', () => {
    showing();

    const table = screen.getByRole('list', {
      name: 'MCP server performance',
    });
    const row = htmlElement(within(table).getByText('linear').closest('li'));

    expect(within(row).getByRole('link', { name: '4' })).toHaveAttribute(
      'href',
      `${RUNS}&server=linear`,
    );
    expect(within(row).getByRole('link', { name: '2.5' })).toHaveAttribute(
      'href',
      `${RUNS}&server=linear`,
    );
    expect(row).toHaveTextContent('Median call420msSlowest 5%2.1s');
    expect(within(row).getByRole('link', { name: '10%' })).toHaveAttribute(
      'href',
      `${RUNS}&serverFailed=linear`,
    );
    expect(within(row).getByRole('link', { name: '25%' })).toHaveAttribute(
      'href',
      `${RUNS}&failedAfter=linear`,
    );
    expect(within(row).getByRole('link', { name: '50%' })).toHaveAttribute(
      'href',
      `${RUNS}&dismissedServer=linear`,
    );
  });

  it('lists the dismissed tools under their server, and tools of no server under Other tools', () => {
    showing();

    const table = screen.getByRole('list', {
      name: 'MCP server performance',
    });
    const rows = [
      ...table.querySelectorAll(
        '[data-slot="mcp-server"], [data-slot="dismissed-tool"]',
      ),
    ].map((each) => each.textContent);

    expect(rows).toEqual([
      expect.stringMatching(/^linear/),
      expect.stringMatching(/^create_issue.*2 runs$/),
      'Other tools',
      expect.stringMatching(/^github\.merge.*1 run$/),
    ]);
    expect(within(table).getByRole('link', { name: '2 runs' })).toHaveAttribute(
      'href',
      `${RUNS}&dismissedTool=create_issue&dismissedServer=linear`,
    );
    expect(within(table).getByRole('link', { name: '1 run' })).toHaveAttribute(
      'href',
      `${RUNS}&dismissedTool=github.merge&dismissedServer=none`,
    );
  });
});
