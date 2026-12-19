import {
  act,
  render,
  renderHook,
  screen,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BeforeAfterHost } from '@/components/features/insights/changes/BeforeAfterHost';
import { ChangesTab } from '@/components/features/insights/changes/ChangesTab';
import type {
  ChangeMarkerResponseDto,
  InsightsPeriodResponseDto,
  LineResponseDto,
  MeasureVerdictResponseDto,
  RunTallyResponseDto,
  StationResponseDto,
} from '@/lib/api';
import { useBeforeAfterActions } from '@/lib/before-after-panel';
import { configPlan } from '@/lib/config-plan';
import { stationNamesOf } from '@/lib/insights';
import type {
  InsightsAgentConfigs,
  InsightsChanges,
} from '@/lib/insights-changes';
import { htmlElement } from '@/test/elements';
import { CANDIDATES } from '@/test/fixtures/insights-candidates';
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

const answer: {
  changes: Queried;
  agentConfigs: Queried;
  candidates: Queried;
  requested: unknown[];
} = {
  changes: queried(undefined),
  agentConfigs: queried(undefined),
  candidates: queried(undefined),
  requested: [],
};

const planned: { entries: unknown[] } = { entries: [] };

vi.mock('@/lib/config-plan', async (original) => {
  const actual = await original<typeof import('@/lib/config-plan')>();
  return { ...actual, configPlan: vi.fn(actual.configPlan) };
});
vi.mock(
  '@/components/features/insights/changes/ConfigPlan',
  async (original) => {
    const actual =
      await original<
        typeof import('@/components/features/insights/changes/ConfigPlan')
      >();
    return {
      ConfigPlan: (props: Parameters<typeof actual.ConfigPlan>[0]) => {
        planned.entries.push(props.entries);
        return actual.ConfigPlan(props);
      },
    };
  },
);
vi.mock('@/hooks/api/useInsightsChanges', () => ({
  useInsightsChanges: () => answer.changes,
}));
vi.mock('@/hooks/api/useConfigChangeOutcomes', () => ({
  useConfigChangeOutcomes: () => queried({ outcomes: [] }),
}));
vi.mock('@/hooks/api/useInsightsAgentConfigs', () => ({
  useInsightsAgentConfigs: (
    _teamId: string,
    _period: string,
    narrowed: unknown,
  ) => {
    answer.requested.push(narrowed);
    return answer.agentConfigs;
  },
}));
vi.mock('@/hooks/api/useInsightsCandidates', () => ({
  insightsCandidatesKeys: { forTeam: () => ['insights', 'candidates'] },
  useInsightsCandidates: () => answer.candidates,
}));
vi.mock('@/hooks/api/useHarnesses', () => ({
  useHarnesses: () => ({
    data: [{ id: 'claude-code', name: 'Claude Code', models: [] }],
  }),
}));
vi.mock('@/hooks/api/useLines', () => ({
  useLines: () => ({
    data: [
      {
        id: 'line_1',
        key: 'delivery',
        name: 'Delivery',
        repositories: [],
        reactions: [],
        stations: [
          {
            id: 'station_impl',
            key: 'implementation',
            name: 'Implementation',
            kind: 'work',
            color: '#000',
            position: 0,
          },
        ],
      },
    ],
  }),
}));

const tally = (over: Partial<RunTallyResponseDto> = {}): RunTallyResponseDto =>
  partial<RunTallyResponseDto>({
    runs: 10,
    cancelled: 0,
    failed: 0,
    stopped: 0,
    checksPassed: 0,
    checksFailed: 0,
    passed: 0,
    merged: 0,
    cost: null,
    unpriced: 0,
    mixedCurrencies: false,
    medianMs: null,
    p90Ms: null,
    ...over,
  });

const CHANGES = partial<InsightsChanges>({
  period: partial<InsightsPeriodResponseDto>({ name: '30d' }),
  judgeChanges: [],
  markers: [
    partial<ChangeMarkerResponseDto>({
      lineId: 'line_1',
      stationId: 'station_impl',
      fingerprint: 'b'.repeat(64),
      previousFingerprint: 'a'.repeat(64),
      firstRunAt: '2026-09-20T10:00:00.000Z',
      runId: 'run_1',
      before: tally(),
      after: tally(),
      verdicts: [
        partial<MeasureVerdictResponseDto>({
          measure: 'accepted_rate',
          before: 0.4,
          after: 0.8,
          measuredBefore: 10,
          measuredAfter: 10,
          currency: null,
          verdict: 'better',
        }),
      ],
      changes: [
        {
          part: 'model',
          name: null,
          kind: 'changed',
          was: 'sonnet',
          now: 'opus',
        },
      ],
    }),
  ],
});

const AGENT_CONFIGS = partial<InsightsAgentConfigs>({
  period: partial<InsightsPeriodResponseDto>({ name: '30d' }),
  stationId: 'station_impl',
  size: null,
  sizes: [
    { size: 'small', maxLines: 50, maxSteps: 20 },
    { size: 'medium', maxLines: 400, maxSteps: 80 },
    { size: 'large', maxLines: null, maxSteps: null },
  ],
  minRuns: 3,
  currency: 'USD',
  agentConfigs: [
    {
      harness: 'claude-code',
      model: 'opus',
      effort: 'high',
      profileKey: null,
      tally: tally(),
      costPerRun: 0.9,
      currency: 'USD',
      priced: true,
      outcomes: {
        accepted: 0.6,
        sent_back: 0.1,
        passed: 0.2,
        checks_passed: 0.9,
        merged: 0.3,
      },
      frontier: ['accepted'],
    },
    {
      harness: 'claude-code',
      model: 'sonnet',
      effort: null,
      profileKey: null,
      tally: tally({ runs: 30 }),
      costPerRun: 1.2,
      currency: 'USD',
      priced: true,
      outcomes: {
        accepted: 0.4,
        sent_back: 0.3,
        passed: 0.2,
        checks_passed: 0.7,
        merged: 0.2,
      },
      frontier: [],
    },
  ],
});

const REPLAYED = {
  ...CANDIDATES,
  stations: [
    {
      ...CANDIDATES.stations[0],
      lineId: 'line_1',
      stationId: 'station_impl',
    },
  ],
};

const filter = async (name: string) => {
  await userEvent.click(await screen.findByRole('button', { name }));
};

const narrowingTo = async (station: string) => {
  await filter('Station');
  await userEvent.click(
    await screen.findByRole('menuitemradio', { name: station }),
  );
};

const NAMES = stationNamesOf([
  partial<LineResponseDto>({
    id: 'line_1',
    key: 'delivery',
    name: 'Delivery',
    repositories: [],
    reactions: [],
    stations: [
      partial<StationResponseDto>({
        id: 'station_impl',
        key: 'implementation',
        name: 'Implementation',
        kind: 'work',
        color: '#000',
        position: 0,
      }),
    ],
  }),
]);

const showing = () =>
  render(
    <MemoryRouter
      initialEntries={['/w/acme/team/team_1/insights?tab=stations']}
    >
      <BeforeAfterHost slug="acme" teamId="team_1" period="30d" names={NAMES}>
        <ChangesTab slug="acme" teamId="team_1" period="30d" names={NAMES} />
      </BeforeAfterHost>
    </MemoryRouter>,
  );

beforeEach(() => {
  answer.changes = queried(CHANGES);
  answer.agentConfigs = queried(AGENT_CONFIGS);
  answer.candidates = queried(REPLAYED);
  answer.requested = [];
  planned.entries = [];
  vi.mocked(configPlan).mockClear();
});

describe('the Changes tab', () => {
  it('shows a faithful skeleton while it loads', () => {
    answer.changes = queried(undefined);

    showing();

    expect(
      screen.getByRole('status', { name: 'Loading the changes' }),
    ).toBeInTheDocument();
  });

  it('offers to try again where it could not load', async () => {
    answer.changes = queried(undefined, 1);

    showing();

    await userEvent.click(screen.getByRole('button', { name: /try again/i }));

    expect(answer.changes.refetch).toHaveBeenCalled();
  });

  it('leads to creating a task where nothing ran', () => {
    answer.changes = queried({ ...CHANGES, markers: [] });
    answer.agentConfigs = queried({
      ...AGENT_CONFIGS,
      agentConfigs: [],
    });

    showing();

    expect(screen.getByText('No runs in this period')).toBeInTheDocument();
  });

  it('lists a judge-only change with its re-judging as its result (R11-P3-10)', () => {
    answer.changes = queried({
      ...CHANGES,
      judgeChanges: [
        {
          lineId: 'line_1',
          stationId: 'station_impl',
          appliedAt: '2026-09-25T10:30:47.000Z',
          pullRequest: 'https://github.com/acme/infra/pull/705',
          proven: true,
          readings: [
            {
              side: 'accepted',
              before: null,
              after: null,
              bar: 0.7,
              atMost: false,
              meets: null,
            },
            {
              side: 'sent-back',
              before: 22 / 28,
              after: 9 / 28,
              bar: 0.3,
              atMost: true,
              meets: false,
            },
            {
              side: 'discordance',
              before: 3 / 7,
              after: 1 / 7,
              bar: 0.2,
              atMost: true,
              meets: true,
            },
          ],
        },
      ],
    });

    showing();

    const changes = screen.getByRole('list', { name: 'Config changes' });
    const rows = htmlElement(changes).querySelectorAll(
      '[data-slot="judge-change"], [data-slot="change-marker"]',
    );
    const judge = htmlElement(rows[0]);

    expect(judge).toHaveAttribute('data-slot', 'judge-change');
    expect(judge).toHaveTextContent('Sep 25');
    expect(judge).toHaveTextContent('Judge claims, re-judged before merge');
    expect(
      within(judge)
        .getAllByRole('listitem')
        .map((each) => each.textContent),
    ).toEqual([
      'Accepted succeed not read',
      'Sent back the judge passes 79% → 32% (at most 30%)',
      'A/A discordance 43% → 14% (at most 20%)',
    ]);
  });

  it('lists judge claims a person took as Spotlight drafted them as not replayed, with no reading (R11-P2-93)', () => {
    answer.changes = queried({
      ...CHANGES,
      judgeChanges: [
        {
          lineId: 'line_1',
          stationId: 'station_impl',
          appliedAt: '2026-09-25T10:30:47.000Z',
          pullRequest: 'https://github.com/acme/infra/pull/706',
          proven: false,
          readings: [],
        },
      ],
    });

    showing();

    const changes = screen.getByRole('list', { name: 'Config changes' });
    const judge = htmlElement(
      htmlElement(changes).querySelector('[data-slot="judge-change"]'),
    );

    expect(judge).toHaveTextContent(
      'Judge claims Spotlight drafted, not replayed before merge',
    );
    expect(judge).not.toHaveTextContent('re-judged');
  });

  it('lists each config change with what changed, and opens its impact', async () => {
    showing();

    const changes = screen.getByRole('list', { name: 'Config changes' });
    const row = htmlElement(
      within(changes)
        .getByRole('link', { name: 'Implementation' })
        .closest('[data-slot="change-marker"]'),
    );

    expect(row).toHaveTextContent('Runs before10');
    expect(row).toHaveTextContent('Runs after10');
    expect(
      within(row).getByRole('list', { name: 'What changed' }),
    ).toBeInTheDocument();

    await userEvent.click(
      within(row).getByRole('button', { name: /^Impact of the / }),
    );

    const panel = screen.getByRole('complementary', {
      name: 'Impact of the change',
    });
    const table = within(panel).getByRole('table', {
      name: 'Runs before and after the change',
    });
    const accepted = within(table).getByRole('row', { name: /Accepted/ });
    expect(accepted).toHaveTextContent('40%80%');
    expect(
      accepted.querySelector('[data-slot="delta"]')?.getAttribute('data-tone'),
    ).toBe('good');
    expect(
      within(panel).getByRole('link', { name: 'Open the station' }),
    ).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/lines/line_1/stations/station_impl',
    );
    expect(
      within(panel).getByRole('link', { name: 'Ask the agent' }),
    ).toBeInTheDocument();
  });

  it('opens a change from its row, marks it, and closes it with Esc', async () => {
    showing();

    const row = htmlElement(
      within(screen.getByRole('list', { name: 'Config changes' }))
        .getByRole('link', { name: 'Implementation' })
        .closest('[data-slot="change-marker"]'),
    );
    const opener = within(row).getByRole('button', {
      name: /^Impact of the Implementation change, first run /,
    });

    await userEvent.click(opener);

    expect(opener).toHaveAttribute('aria-pressed', 'true');
    const panel = screen.getByRole('complementary', {
      name: 'Impact of the change',
    });
    expect(panel).toHaveTextContent(/· first run /);

    await userEvent.click(
      within(panel).getByRole('button', { name: 'Close the change' }),
    );

    expect(opener).toHaveAttribute('aria-pressed', 'false');
    expect(opener).toHaveFocus();

    await userEvent.click(opener);
    await userEvent.keyboard('{Escape}');

    expect(opener).toHaveAttribute('aria-pressed', 'false');
  });

  it('keeps the change open when Esc is meant for something else', async () => {
    showing();

    const changes = screen.getByRole('list', { name: 'Config changes' });
    const opener = within(changes).getAllByRole('button', {
      name: /^Impact of the /,
    })[0];
    await userEvent.click(opener);

    within(changes).getAllByRole('link')[0].focus();
    await userEvent.keyboard('{Escape}');

    expect(opener).toHaveAttribute('aria-pressed', 'true');
    expect(
      screen.getByRole('complementary', { name: 'Impact of the change' }),
    ).toBeInTheDocument();
  });

  it('compares agent configs in a table, marking the frontier', async () => {
    showing();

    await userEvent.click(screen.getByRole('button', { name: 'Table' }));

    const table = screen.getByRole('list', {
      name: 'Harness, model, effort and profile',
    });
    expect(
      within(table).getByRole('button', { name: 'Collapse Claude Code' }),
    ).toBeInTheDocument();
    const opus = htmlElement(
      within(table)
        .getByText('opus, high effort')
        .closest('[data-slot="agent-config-row"]'),
    );

    expect(
      within(opus).getByLabelText('Best for the cost'),
    ).toBeInTheDocument();
    expect(opus).toHaveTextContent('Merged30%');
    await filter('Task size');
    expect(
      await screen.findByRole('menuitemradio', {
        name: /^SmallUp to 50 changed lines/,
      }),
    ).toBeInTheDocument();
  });

  it('narrows the comparison by task size', async () => {
    showing();

    await filter('Task size');
    await userEvent.click(
      await screen.findByRole('menuitemradio', { name: /^Large/ }),
    );

    expect(answer.requested.at(-1)).toEqual({ stationId: null, size: 'large' });
  });

  it('draws no replayed candidates until a station is picked', () => {
    showing();

    expect(
      document.querySelector('[data-slot="replayed-legend"]'),
    ).not.toBeInTheDocument();
    expect(
      document.querySelector('[data-slot="replayed-note"]'),
    ).not.toBeInTheDocument();
  });

  it('sets a narrowed station’s replayed candidates beside its agent configs, marked apart and noted as replay success', async () => {
    showing();

    await narrowingTo('Implementation');

    expect(
      document.querySelector('[data-slot="replayed-legend"]'),
    ).toHaveTextContent(/Searched.*Live config, replayed/);
    expect(
      screen.getByText(
        /Accepted against cost per run. Replayed points show replay success on past tasks./,
      ),
    ).toBeInTheDocument();
    expect(
      document.querySelector('[data-slot="replayed-note"]'),
    ).toHaveTextContent(
      /replay success on up to 18 runs of past tasks, not live outcomes. Each candidate’s own checks and judge decide whether it succeeded/,
    );
  });

  it('lists the replayed rows in their own section of the table, leaving out the unpriced', async () => {
    showing();

    await narrowingTo('Implementation');
    await userEvent.click(screen.getByRole('button', { name: 'Table' }));

    const replayed = screen.getByRole('list', { name: 'Replayed configs' });
    const rowOf = (name: string | RegExp) =>
      within(replayed)
        .queryByText(name)
        ?.closest('[data-slot="replayed-agent-config-row"]');
    expect(rowOf('Live config, replayed')).toHaveTextContent('SourceLive');
    expect(rowOf('opus-with-migrations-skill')).toHaveTextContent(
      '67% of 7 held-out runs',
    );
    expect(rowOf('cursor-careful-profile')).toBeFalsy();
    expect(
      screen.getByRole('list', { name: 'Harness, model, effort and profile' }),
    ).toBeInTheDocument();
  });

  it('leaves out replayed candidates priced in another currency than the agent configs', async () => {
    answer.agentConfigs = queried({ ...AGENT_CONFIGS, currency: 'EUR' });

    showing();
    await narrowingTo('Implementation');

    expect(
      document.querySelector('[data-slot="replayed-legend"]'),
    ).not.toBeInTheDocument();
    expect(
      document.querySelector('[data-slot="replayed-note"]'),
    ).not.toBeInTheDocument();
  });

  it('says task size does not narrow the replayed candidates', async () => {
    showing();
    await narrowingTo('Implementation');

    expect(
      document.querySelector('[data-slot="replayed-note"]'),
    ).toHaveTextContent('The task-size filter doesn’t apply.');
  });

  it('hides replayed points while the chart shows an outcome where lower is better', async () => {
    showing();
    await narrowingTo('Implementation');
    await filter('Measure');
    await userEvent.click(
      await screen.findByRole('menuitemradio', {
        name: 'Sent back by a person',
      }),
    );

    expect(
      document.querySelector('[data-slot="replayed-legend"]'),
    ).not.toBeInTheDocument();
    expect(
      document.querySelector('[data-slot="replayed-note"]'),
    ).toHaveTextContent(
      'Replayed points show success only. They’re hidden while the chart shows Sent back by a person.',
    );
  });

  it('says so where the station’s replayed candidates have no priced live agent config to sit beside', async () => {
    answer.agentConfigs = queried({
      ...AGENT_CONFIGS,
      agentConfigs: AGENT_CONFIGS.agentConfigs.map((each) => ({
        ...each,
        costPerRun: null,
      })),
    });

    showing();
    await narrowingTo('Implementation');

    expect(
      document.querySelector('[data-slot="replayed-note"]'),
    ).toHaveTextContent(
      'Replayed candidates aren’t drawn. No live agent config has a priced outcome.',
    );
  });

  it('keeps the tab whole when the replayed candidates could not be loaded', async () => {
    answer.candidates = queried(undefined, 1);

    showing();
    await narrowingTo('Implementation');

    expect(
      screen.getByText('The replayed candidates could not be loaded.'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('list', { name: 'Config changes' }),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /try again/i }));

    expect(answer.candidates.refetch).toHaveBeenCalled();
  });

  it('opens the impact of a config the station returned to, not its first adoption', async () => {
    const [first] = CHANGES.markers;
    const returned = (runId: string, firstRunAt: string, runs: number) => ({
      ...first,
      runId,
      firstRunAt,
      before: tally({ runs }),
      after: tally({ runs }),
    });
    answer.changes = queried({
      ...CHANGES,
      markers: [
        returned('run_2', '2026-09-20T10:00:00.000Z', 11),
        {
          ...returned('run_3', '2026-09-22T10:00:00.000Z', 12),
          fingerprint: 'a'.repeat(64),
          previousFingerprint: 'b'.repeat(64),
        },
        returned('run_4', '2026-09-24T10:00:00.000Z', 13),
      ],
    });

    showing();

    const rows = [
      ...document.querySelectorAll<HTMLElement>('[data-slot="change-marker"]'),
    ];
    const newest = rows[0];
    await userEvent.click(
      within(newest).getByRole('button', { name: /^Impact of the / }),
    );

    expect(
      rows.map((row) =>
        within(row)
          .getByRole('button', { name: /^Impact of the / })
          .getAttribute('aria-pressed'),
      ),
    ).toEqual(['true', 'false', 'false']);
    expect(
      screen.getByRole('complementary', {
        name: 'Impact of the change',
      }),
    ).toHaveTextContent('Runs1313');
  });

  it('shows a change whose config is not on record in a full line, not cut to the height of a plan line', () => {
    answer.changes = queried({
      ...CHANGES,
      markers: [{ ...CHANGES.markers[0], changes: [] }],
    });
    showing();

    const note = screen.getByText('Config not on record');

    expect(note.closest('.max-h-4')).toBeNull();
    expect(note).toHaveClass('truncate');
  });

  it('names the line each config change was on, leading to it', () => {
    showing();

    const row = htmlElement(
      within(screen.getByRole('list', { name: 'Config changes' }))
        .getByRole('link', { name: 'Implementation' })
        .closest('[data-slot="change-marker"]'),
    );

    expect(within(row).getByRole('link', { name: 'Delivery' })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/lines/line_1',
    );
  });

  it('shows the measure and filters as pickers, clearing the narrowed ones', async () => {
    showing();

    expect(screen.getByRole('button', { name: 'Measure' })).toHaveTextContent(
      'Accepted',
    );
    expect(
      screen.queryByRole('button', { name: 'Clear' }),
    ).not.toBeInTheDocument();

    await narrowingTo('Implementation');

    expect(screen.getByRole('button', { name: 'Station' })).toHaveTextContent(
      'Implementation',
    );

    await userEvent.click(screen.getByRole('button', { name: 'Clear' }));

    expect(answer.requested.at(-1)).toEqual({ stationId: null, size: null });
  });
});

const MANY = partial<InsightsChanges>({
  ...CHANGES,
  markers: ['a', 'b', 'c'].map((each, index) => ({
    ...CHANGES.markers[0],
    runId: `run_${each}`,
    firstRunAt: `2026-09-2${index}T10:00:00.000Z`,
    changes: [
      {
        part: 'model',
        name: null,
        kind: 'changed',
        was: 'sonnet',
        now: `opus-${each}`,
      },
    ],
  })),
});

const rendersOf = (rows: readonly unknown[]) =>
  rows.map((entries) => planned.entries.filter((e) => e === entries).length);

const entriesOfRows = () => [...new Set(planned.entries)];

describe('the Changes tab render cost', () => {
  beforeEach(() => {
    answer.changes = queried(MANY);
  });

  it('plans each marker once, even after the impact panel opens and closes', async () => {
    showing();
    expect(vi.mocked(configPlan).mock.calls).toHaveLength(3);

    await userEvent.click(
      screen.getAllByRole('button', { name: /^Impact of the / })[0],
    );
    const planCalls = vi.mocked(configPlan).mock.calls.length;
    await userEvent.click(
      screen.getAllByRole('button', { name: /^Impact of the / })[0],
    );

    expect(vi.mocked(configPlan).mock.calls).toHaveLength(planCalls);
  });

  it('re-renders no row whose pressed state stays the same when the panel opens and closes', async () => {
    showing();
    const rows = entriesOfRows();
    const before = rendersOf(rows);
    expect(rows).toHaveLength(3);
    const untouched = (now: number[], was: number[], changed: number[]) =>
      now.filter((count, i) => !changed.includes(i) && count > was[i]);

    await userEvent.click(
      screen.getAllByRole('button', { name: /^Impact of the / })[0],
    );
    const opened = rendersOf(rows);
    expect(untouched(opened, before, [0])).toHaveLength(0);

    await userEvent.click(
      screen.getAllByRole('button', { name: /^Impact of the / })[1],
    );
    await userEvent.click(
      screen.getAllByRole('button', { name: /^Impact of the / })[1],
    );
    expect(untouched(rendersOf(rows), opened, [0, 1])).toHaveLength(0);
  });

  it('does not request the changes again when the panel opens', async () => {
    showing();
    const requests = answer.requested.length;

    await userEvent.click(
      screen.getAllByRole('button', { name: /^Impact of the / })[0],
    );

    expect(answer.requested).toHaveLength(requests);
  });
});

describe('the panel actions', () => {
  it('keep their identity while the shown change changes', async () => {
    const { result, rerender } = renderHook(() => useBeforeAfterActions(), {
      wrapper: ({ children }) => (
        <BeforeAfterHost slug="acme" teamId="team_1" period="30d" names={NAMES}>
          {children}
        </BeforeAfterHost>
      ),
    });
    const first = result.current;

    act(() => first.show({ stationId: 's', runId: 'r' }));
    rerender();

    expect(result.current).toBe(first);
  });
});
