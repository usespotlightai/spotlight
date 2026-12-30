import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { failedAny } from '@/lib/insights';
import { DELIVERY_ID } from '@/mocks/world';
import { stationsOf } from '@/mocks/world/insights';
import { lineMaintenanceOf, patternRecords } from '@/mocks/world/patterns';
import { PLATFORM_ID } from '@/mocks/world/platform';
import { REFERENCE_QUESTION } from '@/mocks/world/stations';
import { Station } from '@/routes/Station';
import { htmlElement } from '@/test/elements';

const SEARCH = {
  enabled: true,
  monthlyCeiling: 50,
  canaryMonthlyCeiling: 40,
  currency: 'USD',
  ceiling: 10,
  period: '7d',
  onAlert: true,
  cooldown: '3d',
  agent: null,
  iterations: null,
  repeats: null,
  objective: null,
  keep: [],
};

const line = {
  id: 'line_1',
  key: 'default',
  name: 'Default',
  reactions: [],
  source: null,
  replayCheck: null,
  stations: [
    {
      id: 'station_0',
      name: 'Backlog',
      position: 0,
      color: '#a3a8b0',
      kind: 'backlog',
      skills: [],
      tools: [],
      alerts: [],
      judge: null,
      search: null,
    },
    {
      id: 'station_1',
      key: 'triage',
      name: 'Triage',
      position: 1,
      color: '#93a1b5',
      description: 'Where new work lands.',
      kind: 'work',
      skills: [],
      tools: [],
      alerts: [],
      judge: null,
      referenceQuestion: REFERENCE_QUESTION,
      search: { ...SEARCH, enabled: false },
    },
    {
      id: 'station_2',
      key: 'spec',
      name: 'Spec',
      position: 2,
      color: '#5c66d9',
      harness: 'claude-code',
      model: 'sonnet',
      effort: 'high',
      agentPrompt: '## Role\n\n- Sort the queue\n- Ask when unsure',
      kind: 'work',
      ends: true,
      skills: ['our-migrations', 'grafana-dashboards'],
      tools: [
        {
          value: 'pull-request',
          called: 'pull-request',
          origin: 'built-in',
        },
        {
          value: 'grafana.search',
          called: 'grafana.search',
          origin: 'integration',
        },
      ],
      search: SEARCH,
      judge: {
        claims: ['The change does only what the spec requires'],
        passThreshold: 1,
      },
      referenceQuestion: REFERENCE_QUESTION,
      alerts: [
        {
          measure: 'sent_back_rate',
          risesBy: 0.2,
          above: null,
          fallsBy: null,
          below: null,
          over: 20,
        },
        {
          measure: 'cost_per_run',
          risesBy: null,
          above: 2,
          fallsBy: null,
          below: null,
          over: 10,
        },
        {
          measure: 'accepted_rate',
          risesBy: null,
          above: null,
          fallsBy: 0.1,
          below: null,
          over: 20,
        },
      ],
    },
    {
      id: 'station_3',
      name: 'Completed',
      position: 3,
      color: '#a3a8b0',
      kind: 'completed',
      skills: [],
      tools: [],
      alerts: [],
      judge: null,
      search: null,
    },
  ],
  repositories: [
    {
      fullName: 'usespotlightai/spotlight',
      host: 'github',
      url: 'https://github.com/usespotlightai/spotlight',
    },
  ],
};

const lines = vi.fn<(...args: unknown[]) => unknown>();
const failing = vi.fn<() => boolean>();
const refetch = vi.fn();

vi.mock('@/hooks/api/useLines', () => ({
  useLines: () => ({
    data: lines(),
    isPending: lines() === undefined,
    errorUpdateCount: failing() ? 1 : 0,
    isFetching: false,
    refetch,
  }),
}));

vi.mock('@/hooks/api/useWorkspace', () => ({
  useWorkspace: () => ({
    data: { teams: [{ id: 'team_1', name: 'Platform' }] },
    isPending: false,
  }),
}));

vi.mock('@/hooks/api/useCustomSettingsPages', () => ({
  useCustomSettingsPages: () => ({ data: [] }),
}));

vi.mock('@/hooks/api/useHarnesses', () => ({
  useHarnesses: () => ({
    data: [
      {
        id: 'claude-code',
        name: 'Claude Code',
        models: [{ id: 'sonnet', name: 'Sonnet' }],
        defaultModel: 'sonnet',
        efforts: ['low', 'high'],
      },
    ],
  }),
}));

const outcomes = vi.fn<(...args: unknown[]) => unknown>();
const outcomesFailing = vi.fn<() => boolean>();
const outcomesError = vi.fn<(...args: unknown[]) => unknown>();
const refetchOutcomes = vi.fn();

vi.mock('@/hooks/api/useStationInsights', () => ({
  useStationInsights: () => ({
    data: outcomes(),
    isPending: outcomes() === undefined,
    errorUpdateCount: outcomesFailing() ? 1 : 0,
    error: outcomesError(),
    isFetching: false,
    refetch: refetchOutcomes,
  }),
}));

const worthImproving = vi.fn<(...args: unknown[]) => unknown>();

const periodReport = () => {
  const [report] = stationsOf(PLATFORM_ID, '30d').stations.filter(failedAny);

  return { ...report, lineId: 'line_1', stationId: 'station_2' };
};

vi.mock('@/hooks/api/useInsightsStations', () => ({
  useInsightsStations: () => ({
    data: { stations: [periodReport()] },
    isPending: false,
    errorUpdateCount: 0,
    isFetching: false,
    refetch: vi.fn(),
  }),
}));

vi.mock('@/hooks/api/useCanaries', () => ({
  useCanaries: () => ({ data: [] }),
}));

vi.mock('@/hooks/api/useReplaySet', () => ({
  useReplaySet: () => ({
    data: undefined,
    isPending: false,
    errorUpdateCount: 1,
    error: { status: 404 },
  }),
  useDropReplaySetEntry: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock('@/hooks/api/useStopCanary', () => ({
  useStopCanary: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock('@/hooks/api/useInsightsOverview', () => ({
  useInsightsOverview: () => ({
    data: { worthImproving: worthImproving() },
    isPending: false,
    errorUpdateCount: 0,
  }),
}));

const maintenance = vi.fn<(...args: unknown[]) => unknown>();
const running = vi.fn<(...args: unknown[]) => unknown>();
const runningFailing = vi.fn<() => boolean>();
const runningFetching = vi.fn<() => boolean>();
const refetchRunning = vi.fn<() => Promise<unknown>>();

vi.mock('@/hooks/api/useMaintenance', () => ({
  useLineMaintenance: () => ({
    data: maintenance(),
    isPending: maintenance() === undefined,
    errorUpdateCount: 0,
    isFetching: false,
    refetch: vi.fn(),
  }),
}));

const stopRunning =
  vi.fn<
    (
      input: unknown,
      options?: { onSuccess?: (note: string | null) => void },
    ) => void
  >();

vi.mock('@/hooks/api/useStopRunningReplays', () => ({
  useStopRunningReplays: () => ({
    mutate: stopRunning,
    isPending: false,
    isSuccess: false,
    isError: false,
  }),
}));

const calibrationPlan = vi.fn<() => unknown>();
const calibrationFetching = vi.fn<() => boolean>();
const startCalibration = vi.fn<(input: unknown) => void>();

vi.mock('@/hooks/api/useCalibration', () => ({
  useCalibrationPlan: () => ({
    data: calibrationPlan(),
    isPending: calibrationPlan() === undefined,
    isFetching: calibrationFetching(),
    isError: false,
    error: null,
  }),
  useStartCalibration: () => ({
    mutate: startCalibration,
    isPending: false,
    isError: false,
  }),
  useProposeCeilingRaise: () => ({
    mutate: vi.fn(),
    isPending: false,
    isSuccess: false,
    isError: false,
  }),
}));

vi.mock('@/hooks/api/useStationRunningReplays', () => ({
  useStationRunningReplays: () => ({
    data: running(),
    isPending: running() === undefined,
    errorUpdateCount: runningFailing() ? 1 : 0,
    isFetching: runningFetching(),
    refetch: refetchRunning,
  }),
}));

vi.mock('@/hooks/api/useStationCalibration', () => ({
  useStationCalibration: () => ({
    data: undefined,
    isPending: false,
    errorUpdateCount: 0,
    isFetching: false,
    refetch: vi.fn(),
  }),
}));

const searchReasons = vi.fn<
  () => {
    kind: string;
    blocking: boolean;
    severity: string;
    reason: string;
    todo: string;
  }[]
>();
const sentBackNote = vi.fn<() => string | null>();
const lackOf = (note: string | null) =>
  note === null ? null : { tasks: 0, needed: 5, note };
const searchabilityFailing = vi.fn<() => number | null>();
const searchabilityPending = vi.fn<() => boolean>();

vi.mock('@/hooks/api/useStationSearchability', () => ({
  useStationSearchability: () => {
    const status = searchabilityFailing();

    if (searchabilityPending()) {
      return {
        data: undefined,
        isPending: true,
        errorUpdateCount: 0,
        isFetching: true,
        refetch: vi.fn(),
      };
    }

    return status === null
      ? {
          data: {
            searchable: !searchReasons().some((each) => each.blocking),
            calibration: null,
            reasons: searchReasons().map((each) => ({
              ...each,
              draft: null,
            })),
            sentBackLack: lackOf(sentBackNote()),
            judge: {
              judgedBy: 'claude-opus-5-5 (high) on profile careful',
              heldBecause: null,
            },
          },
          isPending: false,
          errorUpdateCount: 0,
          isFetching: false,
          refetch: vi.fn(),
        }
      : {
          data: undefined,
          error: { status },
          isPending: false,
          errorUpdateCount: 1,
          isFetching: false,
          refetch: vi.fn(),
        };
  },
}));

const NOTHING_RUNNING = { search: null, calibration: null, checks: [] };

const COST_OUTLIER = {
  ...lineMaintenanceOf(DELIVERY_ID, []),
  patterns: [
    {
      ...Object.values(patternRecords())[0].pattern,
      id: 'pattern_cost',
      summary: 'Spec costs $0.25 per accepted run, 49.3× its baseline',
      state: 'surfaced',
      stationIds: ['station_2'],
    },
  ],
};

const CHANGE_TEST = {
  search: {
    searchId: 'search_1',
    trigger: 'request',
    state: 'seeding',
    calibrating: false,
    startedAt: '2026-12-03T00:15:00.000Z',
    requested: ['back-to-haiku-low'],
    askedFor: [],
    spent: { amount: 3.44, currency: 'USD' },
    ceiling: { amount: 10, currency: 'USD' },
    plan: {
      patternTasks: 4,
      otherTasks: 10,
      heldOutTasks: 4,
      repeats: 2,
      seedRepeats: 3,
      candidates: 4,
      runs: 138,
      expected: { amount: 6.9, currency: 'USD' },
      perRun: null,
      paidRuns: null,
      judging: null,
    },
    pattern: {
      proof: 'replay',
      reproduction: {
        tasks: 4,
        shown: 6,
        scored: 8,
        otherShown: 1,
        otherScored: 20,
      },
      failureKind: 'task-bound',
    },
    ladder: [],
  },
  calibration: null,
  checks: [
    {
      checkId: 'check_1',
      pullRequest: 42,
      commit: null,
      startedAt: '2026-12-03T00:20:00.000Z',
      plan: {
        tasks: 14,
        patternTasks: 4,
        repeats: 1,
        baselineRepeats: 3,
        ceiling: { amount: 10, currency: 'USD' },
      },
    },
  ],
};

const TALLY = {
  runs: 42,
  failed: 1,
  stopped: 0,
  checksPassed: 30,
  checksFailed: 2,
  accepted: 28,
  sentBack: 3,
  resolutions: { accepted: 28, sentBack: 3, movedOn: 0, failed: 1, other: 10 },
  resolutionShares: {
    accepted: 28 / 42,
    sentBack: 3 / 42,
    movedOn: 0,
    failed: 1 / 42,
    other: 10 / 42,
  },
  stationOutcomes: { succeeded: 28, cameBack: 3, noVerdict: 11 },
  successRate: 28 / 31,
  cancelled: 0,
  passed: 0,
  merged: 20,
  cost: null,
  medianMs: null,
  p90Ms: null,
  unpriced: 0,
  mixedCurrencies: false,
};

const run = (runId: string, ending: string) => ({
  runId,
  taskId: `task_${runId}`,
  endedAt: new Date().toISOString(),
  ending,
  resolution: ending === 'failed' ? 'failed' : 'other',
  failure: null,
  runNumber: 1,
  usage: null,
  checks: 'passed',
  humanAction: null,
  passed: null,
  pullRequestState: null,
});

const OUTCOMES = {
  stationId: 'station_2',
  groups: [
    {
      ran: true,
      pullRequest: null,
      firstRunId: 'run_2',
      firstDay: '2026-10-28',
      fingerprint: 'a'.repeat(64),
      config: null,
      changes: [],
      tally: TALLY,
      runs: [run('run_3', 'completed'), run('run_2', 'failed')],
    },
    {
      ran: true,
      pullRequest: null,
      firstRunId: 'run_1',
      fingerprint: 'b'.repeat(64),
      config: null,
      changes: [],
      tally: TALLY,
      runs: [run('run_1', 'stopped')],
    },
  ],
  inForce: {
    tally: TALLY,
    taskFailures: [],
    runFailures: [{ failure: 'exited', runs: 1, runIds: ['run_failed'] }],
  },
};

const INSIGHTS = '/w/acme/team/team_1/insights';
function HandedOver() {
  const state: unknown = useLocation().state;
  const handed = typeof state === 'object' && state !== null ? state : {};
  const targetStation =
    'targetStation' in handed ? handed.targetStation : undefined;
  const prompt =
    'prompt' in handed && typeof handed.prompt === 'string'
      ? handed.prompt
      : '';

  return (
    <>
      <pre data-slot="handed-over">{JSON.stringify(targetStation)}</pre>
      <pre data-slot="handed-prompt">{prompt}</pre>
    </>
  );
}

const renderAt = (stationId: string, tab = '') =>
  render(
    <MemoryRouter
      initialEntries={[
        `/w/acme/team/team_1/lines/line_1/stations/${stationId}${tab && `/${tab}`}`,
      ]}
    >
      <Routes>
        <Route
          path="/w/:slug/team/:teamId/lines/:lineId/stations/:stationId/:tab?"
          element={<Station />}
        />
        <Route path="/w/:slug/team/:teamId/agent" element={<HandedOver />} />
      </Routes>
    </MemoryRouter>,
  );

const sectionTitled = (title: string): HTMLElement =>
  htmlElement(screen.getByRole('heading', { name: title }).closest('section'));

const TOO_FEW_PAIRED = {
  kind: 'replay-uncalibrated',
  blocking: true,
  severity: 'warning',
  reason: 'Too few tasks were replayed twice to calibrate.',
  todo: 'Tasks replayed twice: 3 of 10 needed. Calibrate the station.',
};

const CALIBRATION_PLAN = {
  stationId: 'station_2',
  tasks: 30,
  repeats: 2,
  runs: 60,
  expected: { amount: 16.8, currency: 'USD' },
  perRun: null,
  paidRuns: null,
  judging: { amount: 18, currency: 'USD' },
  ceiling: { amount: 40, currency: 'USD' },
  needed: null,
  resumes: null,
  refusal: null,
  judge: {
    judgedBy: 'claude-opus-5-5 (high) on profile careful',
    heldBecause: null,
  },
};

beforeEach(() => {
  lines.mockReturnValue([line]);
  failing.mockReturnValue(false);
  refetch.mockClear();
  outcomes.mockReturnValue(OUTCOMES);
  outcomesFailing.mockReturnValue(false);
  outcomesError.mockReturnValue(null);
  refetchOutcomes.mockClear();
  worthImproving.mockReturnValue([]);
  maintenance.mockReturnValue(lineMaintenanceOf(DELIVERY_ID, []));
  running.mockReturnValue(NOTHING_RUNNING);
  calibrationPlan.mockReturnValue(undefined);
  calibrationFetching.mockReturnValue(false);
  startCalibration.mockClear();
  searchReasons.mockReturnValue([]);
  sentBackNote.mockReturnValue(null);
  searchabilityFailing.mockReturnValue(null);
  searchabilityPending.mockReturnValue(false);
  runningFailing.mockReturnValue(false);
  runningFetching.mockReturnValue(false);
  refetchRunning.mockResolvedValue(undefined);
  localStorage.clear();
});

describe('Station', () => {
  it('opens on the station’s own name and what it is for', () => {
    renderAt('station_1');

    expect(screen.getByRole('heading', { name: 'Triage' })).toBeInTheDocument();
    expect(screen.getByText('Where new work lands.')).toBeInTheDocument();
  });

  it('names the team, the line and the station it is showing', () => {
    renderAt('station_1');

    expect(
      screen.getByRole('navigation', { name: 'Breadcrumb' }),
    ).toHaveTextContent(/Platform\s*Default\s*Triage/);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Triage' }),
    ).toBeInTheDocument();
  });

  it('walks back to the team and the board from the breadcrumbs, leaving the station unlinked', () => {
    renderAt('station_1');

    const crumbs = within(
      screen.getByRole('navigation', { name: 'Breadcrumb' }),
    );

    expect(crumbs.getByRole('link', { name: /Platform/ })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1',
    );
    expect(crumbs.getByRole('link', { name: 'Default' })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/lines/line_1',
    );
    expect(
      crumbs.queryByRole('link', { name: 'Triage' }),
    ).not.toBeInTheDocument();
  });

  it('paints its icon the colour the station carries', () => {
    renderAt('station_1');

    expect(
      document.querySelector('[data-slot="station-icon"] circle'),
    ).toHaveAttribute('stroke', '#93a1b5');
  });

  it('keeps the shape of the station while the line loads', () => {
    lines.mockReturnValue(undefined);

    renderAt('station_2');

    expect(
      screen.getByRole('status', { name: 'Loading station' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Station not found')).not.toBeInTheDocument();
  });

  it('keeps the shape of the overview while the line loads', () => {
    lines.mockReturnValue(undefined);

    renderAt('station_2');

    const overview = screen.getByRole('status', {
      name: 'Loading station',
    });
    expect(overview).toHaveTextContent('What needs attention');
    expect(overview).toHaveTextContent('Runs');
    expect(overview).toHaveTextContent('Latest runs on this config');
  });

  it('says the station could not be loaded, and tries again on request', async () => {
    const user = userEvent.setup();
    lines.mockReturnValue(undefined);
    failing.mockReturnValue(true);

    renderAt('station_2');

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Couldn’t load the station.',
    );
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(refetch).toHaveBeenCalled();
  });

  it('says so when there is no station at that address', () => {
    renderAt('station_missing');

    expect(
      screen.getByRole('heading', { name: 'Station not found' }),
    ).toBeInTheDocument();
  });

  describe('its ends', () => {
    it('says nothing runs at the backlog, offering no tabs', () => {
      renderAt('station_0');

      expect(screen.getByText(/Tasks wait in the backlog/)).toBeInTheDocument();
      expect(
        screen.queryByRole('navigation', { name: 'Station' }),
      ).not.toBeInTheDocument();
    });

    it('says nothing runs where tasks are completed, offering nothing to improve', () => {
      renderAt('station_3');

      expect(
        screen.getByText(/Completed tasks arrive here/),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('heading', { name: 'Worth improving' }),
      ).not.toBeInTheDocument();
    });
  });

  it('offers the activity and the config as tabs, opening on the activity', () => {
    renderAt('station_2');

    const tabs = within(screen.getByRole('navigation', { name: 'Station' }));

    expect(tabs.getAllByRole('link').map((each) => each.textContent)).toEqual([
      'Activity',
      'Config',
    ]);
    expect(tabs.getByRole('link', { name: 'Activity' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(tabs.getByRole('link', { name: 'Config' })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/lines/line_1/stations/station_2/config',
    );
    expect(
      screen.getByRole('heading', { name: 'What needs attention' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: 'Config' }),
    ).not.toBeInTheDocument();
  });

  it('shows the config on its own tab', () => {
    renderAt('station_2', 'config');

    expect(
      within(screen.getByRole('navigation', { name: 'Station' })).getByRole(
        'link',
        { name: 'Config' },
      ),
    ).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('region', { name: 'Config' })).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'What needs attention' }),
    ).not.toBeInTheDocument();
  });

  it.each(['judge', 'improve'])(
    'opens the activity where the station has no %s tab',
    (tab) => {
      renderAt('station_2', tab);

      expect(
        within(screen.getByRole('navigation', { name: 'Station' })).getByRole(
          'link',
          { name: 'Activity' },
        ),
      ).toHaveAttribute('aria-current', 'page');
      expect(
        screen.getByRole('heading', { name: 'What needs attention' }),
      ).toBeInTheDocument();
    },
  );

  describe('its overview', () => {
    it('says each section’s own period where it differs from the one picked', () => {
      const { unmount } = renderAt('station_2');

      expect(
        within(sectionTitled('What needs attention')).getByText('Past 30 days'),
      ).toBeInTheDocument();
      expect(
        within(sectionTitled('Recent runs')).queryByText('Live config'),
      ).not.toBeInTheDocument();
      unmount();

      renderAt('station_2', '?period=7d');

      expect(
        within(sectionTitled('Recent runs')).getByText('Live config'),
      ).toBeInTheDocument();
      expect(
        within(sectionTitled('What needs attention')).queryByText(
          'Past 30 days',
        ),
      ).not.toBeInTheDocument();
    });

    it('says why the live config’s runs failed', () => {
      renderAt('station_2');

      expect(sectionTitled('Why runs failed')).toHaveTextContent('exited');
    });

    it('leaves out why runs failed where no run on the live config failed', () => {
      outcomes.mockReturnValue({
        ...OUTCOMES,
        inForce: { ...OUTCOMES.inForce, runFailures: [] },
      });

      renderAt('station_2');

      expect(
        screen.queryByRole('heading', { name: 'Why runs failed' }),
      ).not.toBeInTheDocument();
    });

    it('sums up a picked period with its changes and why runs failed', () => {
      renderAt('station_2', '?period=30d');

      expect(
        screen.getByRole('button', { name: 'Time range' }),
      ).toHaveTextContent('Past 30 days');
      expect(
        document.querySelectorAll(
          '[data-slot="station-summary"] [data-slot="insights-tile"]',
        ).length,
      ).toBeGreaterThan(0);
      expect(sectionTitled('Why runs failed')).toBeInTheDocument();
    });

    it('sums up the latest runs on the live config, with the period to pick', () => {
      renderAt('station_2');

      const tiles = [
        ...document.querySelectorAll('[data-slot="insights-tile"]'),
      ].map((stat) => stat.textContent);

      expect(tiles).toHaveLength(5);
      expect(tiles[0]).toBe('Runs42');
      expect(tiles[1]).toMatch(
        /^Outcomes67% accepted7% ?sent back by a person2% ?failed$/,
      );
      expect(tiles[2]).toMatch(/^Station success90%3 came back$/);
      expect(tiles[3]).toMatch(/^Cost/);
      expect(tiles[4]).toMatch(/^Median run/);
      expect(
        screen.getByRole('button', { name: 'Time range' }),
      ).toHaveTextContent('Live config');
    });

    it('sums up nothing where no run has run a config yet', () => {
      outcomes.mockReturnValue({ ...OUTCOMES, inForce: null });

      renderAt('station_2');

      expect(sectionTitled('Latest runs on this config')).toHaveTextContent(
        'No run on a config yet.',
      );
      expect(
        document.querySelector('[data-slot="station-summary"]'),
      ).not.toBeInTheDocument();
    });

    it('lists the recent runs of the live config newest first, each linking to the run', () => {
      renderAt('station_2');

      const runs = within(screen.getByRole('list', { name: 'Recent runs' }));

      expect(
        runs
          .getAllByRole('link')
          .map((each) => [each.textContent, each.getAttribute('href')]),
      ).toEqual([
        ['Completed', '/w/acme/team/team_1/runs/run_3'],
        ['Failed', '/w/acme/team/team_1/runs/run_2'],
      ]);
    });

    it('says the number counts runs of the task, and the pull requests are the task’s', () => {
      outcomes.mockReturnValue({
        ...OUTCOMES,
        groups: [
          {
            ...OUTCOMES.groups[0],
            runs: [
              { ...run('run_3', 'completed'), pullRequestState: 'merged' },
            ],
          },
        ],
      });

      renderAt('station_2');

      const row = screen
        .getByRole('list', { name: 'Recent runs' })
        .querySelector('li');

      expect(row).toHaveTextContent('Run on task1');
      expect(row).toHaveTextContent('Task’s pull requestsAll merged');
      expect(row).not.toHaveTextContent('Run number');
    });

    it('explains the run and pull request columns in their headings', () => {
      renderAt('station_2');

      const hintOf = (label: string) =>
        [...document.querySelectorAll('[data-slot="nested-headings"] > div')]
          .find((cell) => cell.textContent === label)
          ?.querySelector('[aria-describedby]');

      expect(hintOf('Run on task')).toHaveAccessibleDescription(
        'Run number for this task at this station, starting at 1.',
      );
      expect(hintOf('Task’s pull requests')).toHaveAccessibleDescription(
        /A dash means the task has no pull requests\.$/,
      );
    });

    it('shows a dash for a task with no pull request', () => {
      outcomes.mockReturnValue({
        ...OUTCOMES,
        groups: [{ ...OUTCOMES.groups[0], runs: [run('run_3', 'completed')] }],
      });

      renderAt('station_2');

      expect(
        screen.getByRole('list', { name: 'Recent runs' }).querySelector('li'),
      ).toHaveTextContent('Task’s pull requests–');
    });

    it('links to all the station’s runs in Insights', () => {
      renderAt('station_2');

      expect(screen.getByRole('link', { name: 'All runs' })).toHaveAttribute(
        'href',
        `${INSIGHTS}?tab=traces&stationId=station_2`,
      );
    });

    it('keeps the place of its runs while they load', () => {
      outcomes.mockReturnValue(undefined);

      renderAt('station_2');

      expect(
        screen.getByRole('status', { name: 'Loading station runs' }),
      ).toBeInTheDocument();
    });

    it('says its runs could not be loaded, and tries again on request', async () => {
      const user = userEvent.setup();
      outcomes.mockReturnValue(undefined);
      outcomesFailing.mockReturnValue(true);

      renderAt('station_2');

      expect(screen.getByRole('alert')).toHaveTextContent(
        'Couldn’t load the station’s runs.',
      );

      await user.click(screen.getByRole('button', { name: 'Try again' }));

      expect(refetchOutcomes).toHaveBeenCalled();
    });

    it('tells someone off the team that only its members can see its runs', () => {
      outcomes.mockReturnValue(undefined);
      outcomesFailing.mockReturnValue(true);
      outcomesError.mockReturnValue({ statusCode: 404 });

      renderAt('station_2');

      expect(
        screen.getByText('Only team members can see this station’s runs'),
      ).toBeInTheDocument();
    });

    it('shows one empty state with a way to create a task where no run has reached the station', () => {
      outcomes.mockReturnValue({
        stationId: 'station_2',
        groups: [],
        inForce: null,
      });

      renderAt('station_2');

      expect(screen.getByText('No runs yet')).toBeInTheDocument();
      expect(
        screen.getByRole('link', { name: 'Create a task' }),
      ).toHaveAttribute('href', '/w/acme/team/team_1/lines/line_1');
      for (const title of [
        'Latest runs on this config',
        'What needs attention',
        'Canary',
        'Recent runs',
      ]) {
        expect(
          screen.queryByRole('heading', { name: title }),
        ).not.toBeInTheDocument();
      }
      expect(
        screen.queryByRole('button', { name: 'Time range' }),
      ).not.toBeInTheDocument();
    });

    it('lists what the station’s config lacks where no run has reached the station', () => {
      outcomes.mockReturnValue({
        stationId: 'station_2',
        groups: [],
        inForce: null,
      });
      searchReasons.mockReturnValue([
        {
          kind: 'no-judge',
          blocking: false,
          severity: 'info',
          reason: 'The station has no judge.',
          todo: 'Please add a judge block.',
        },
      ]);

      renderAt('station_2');

      const attention = sectionTitled('What needs attention');
      expect(attention).toHaveTextContent('The station has no judge.');
      expect(attention).not.toHaveTextContent('No signal got worse');
    });

    it('leaves out what needs attention where no run has reached the station and nothing holds its search back', () => {
      outcomes.mockReturnValue({
        stationId: 'station_2',
        groups: [],
        inForce: null,
      });

      renderAt('station_2');

      expect(screen.getByText('No runs yet')).toBeInTheDocument();
      expect(
        screen.queryByRole('heading', { name: 'What needs attention' }),
      ).not.toBeInTheDocument();
    });
  });

  describe('what needs attention', () => {
    it('shows what is worth improving at the station', () => {
      renderAt('station_2');

      const attention = sectionTitled('What needs attention');

      expect(attention).toHaveTextContent('All signals are healthy');
    });

    it('shows what got worse at the station against before and the team', () => {
      worthImproving.mockReturnValue([
        {
          lineId: 'line_1',
          stationId: 'station_2',
          runs: 20,
          worstBy: 2.5,
          mixedCurrencies: false,
          signals: [
            {
              signal: 'sent-back',
              now: 0.3,
              before: 0.1,
              team: 0.12,
              rose: true,
              trails: true,
              flaggedAbove: 0.2,
            },
          ],
        },
      ]);

      renderAt('station_2');

      expect(
        within(sectionTitled('What needs attention'))
          .getAllByRole('img')
          .map((each) => each.getAttribute('aria-label'))
          .filter((label) => label !== 'More information'),
      ).toEqual([expect.stringMatching(/^Sent back by a person 30%/)]);
    });

    it('opens a chat with the agent about one signal, handing over the station and what needs attention', async () => {
      const user = userEvent.setup();
      worthImproving.mockReturnValue([
        {
          lineId: 'line_1',
          stationId: 'station_2',
          runs: 20,
          worstBy: 2.5,
          mixedCurrencies: false,
          signals: [
            {
              signal: 'sent-back',
              now: 0.3,
              before: 0.1,
              team: 0.12,
              rose: true,
              trails: true,
              flaggedAbove: 0.2,
            },
          ],
        },
      ]);

      renderAt('station_2');

      await user.click(
        within(
          screen.getByRole('list', { name: 'Signals worth improving' }),
        ).getByRole('link', { name: 'Ask the agent' }),
      );

      expect(
        document.querySelector('[data-slot="signals-healthy"]'),
      ).not.toBeInTheDocument();
      expect(
        document.querySelector('[data-slot="handed-prompt"]'),
      ).toHaveTextContent(
        /^Sent back by a person 30%.*What should change at this station\?$/,
      );
      expect(
        JSON.parse(
          document.querySelector('[data-slot="handed-over"]')?.textContent ??
            '',
        ),
      ).toMatchObject({ stationId: 'station_2' });
    });

    it('says when nothing needs attention', () => {
      renderAt('station_2');

      expect(sectionTitled('What needs attention')).toHaveTextContent(
        'All signals are healthy',
      );
    });

    it('says why config search can’t run where the station’s attention is', () => {
      searchReasons.mockReturnValue([
        {
          kind: 'no-replay-check',
          blocking: true,
          severity: 'warning',
          reason: 'The line has no replay_check block.',
          todo: 'Add a replay_check block to the line to set the budget for calibration.',
        },
      ]);

      renderAt('station_2');

      const attention = sectionTitled('What needs attention');
      expect(
        within(attention).getByText('The line has no replay_check block.'),
      ).toBeInTheDocument();
      expect(attention).toHaveTextContent('No signal got worse');
      expect(attention).not.toHaveTextContent('All signals are healthy');
    });

    it('starts a calibration where the station needs one, once a person saw its plan and cost (R10-7)', async () => {
      const user = userEvent.setup();
      searchReasons.mockReturnValue([TOO_FEW_PAIRED]);
      calibrationPlan.mockReturnValue(CALIBRATION_PLAN);

      renderAt('station_2');

      await user.click(screen.getByRole('button', { name: 'Calibrate' }));
      expect(
        screen.getByText(
          '30 tasks, 2 repeats: 60 runs at about $16.80 plus $18.00 for judging, within the $40.00 limit.',
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          'Judged by claude-opus-5-5 (high) on profile careful.',
        ),
      ).toBeInTheDocument();
      await user.click(
        htmlElement(
          screen.getAllByRole('button', { name: 'Calibrate' }).at(-1),
        ),
      );
      expect(startCalibration).toHaveBeenCalledWith({
        teamId: 'team_1',
        stationId: 'station_2',
      });
    });

    it('says why a calibration can’t start, and doesn’t start one (R10-7)', async () => {
      const user = userEvent.setup();
      searchReasons.mockReturnValue([TOO_FEW_PAIRED]);
      calibrationPlan.mockReturnValue({
        ...CALIBRATION_PLAN,
        refusal: 'Please raise it in Terraform.',
      });

      renderAt('station_2');

      await user.click(screen.getByRole('button', { name: 'Calibrate' }));
      expect(
        screen.getByText('Please raise it in Terraform.'),
      ).toBeInTheDocument();
      const confirm = screen
        .getAllByRole('button', { name: 'Calibrate' })
        .at(-1);
      expect(confirm).toBeDisabled();
    });

    it('says the need over the ceiling once, beside Propose, when a raise is offered (R11 F11)', async () => {
      const user = userEvent.setup();
      searchReasons.mockReturnValue([TOO_FEW_PAIRED]);
      calibrationPlan.mockReturnValue({
        ...CALIBRATION_PLAN,
        ceiling: { amount: 8, currency: 'USD' },
        needed: { amount: 31.82, currency: 'USD' },
        refusal:
          'A calibration needs about 31.82 USD, over the 8.00 USD replay_check ceiling.',
        raise: {
          ceiling: 'replay_check',
          to: { amount: 32, currency: 'USD' },
          proposed: null,
          failed: null,
        },
      });

      renderAt('station_2');

      await user.click(screen.getByRole('button', { name: 'Calibrate' }));
      expect(
        screen.getByText(
          'Estimated cost for 30 tasks, 2 repeats: 60 runs including judging: $31.82. This exceeds the $8.00 limit.',
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText(/replay_check ceiling\.$/)).toBeNull();
      expect(
        screen.getByRole('button', { name: 'Propose $32' }),
      ).toBeInTheDocument();
      expect(
        screen.getAllByRole('button', { name: 'Calibrate' }).at(-1),
      ).toBeDisabled();
    });

    it('doesn’t start on an earlier plan while it reads the plan again (R10-7)', async () => {
      const user = userEvent.setup();
      searchReasons.mockReturnValue([TOO_FEW_PAIRED]);
      calibrationPlan.mockReturnValue(CALIBRATION_PLAN);
      calibrationFetching.mockReturnValue(true);

      renderAt('station_2');

      await user.click(screen.getByRole('button', { name: 'Calibrate' }));
      expect(screen.getByText('Reading the plan…')).toBeInTheDocument();
      expect(
        screen.getAllByRole('button', { name: 'Calibrate' }).at(-1),
      ).toBeDisabled();
    });

    it('offers no calibration while a search runs, which calibrates the station itself (R10-7)', () => {
      searchReasons.mockReturnValue([TOO_FEW_PAIRED]);
      running.mockReturnValue(CHANGE_TEST);

      renderAt('station_2');

      expect(
        screen.queryByRole('button', { name: 'Calibrate' }),
      ).not.toBeInTheDocument();
    });

    it('still calls a station healthy when it only lacks a judge, or when a person turned searches off', () => {
      searchReasons.mockReturnValue([
        {
          kind: 'no-judge',
          blocking: false,
          severity: 'info',
          reason: 'The station has no judge.',
          todo: 'Please add a judge block.',
        },
      ]);

      const { unmount } = renderAt('station_2');

      expect(sectionTitled('What needs attention')).toHaveTextContent(
        'All signals are healthy',
      );
      unmount();

      searchReasons.mockReturnValue([
        {
          kind: 'searches-off',
          blocking: true,
          severity: 'info',
          reason: 'Searches are off for this station.',
          todo: 'Please turn search on for the line or the station.',
        },
      ]);

      renderAt('station_2');

      const attention = sectionTitled('What needs attention');
      expect(attention).toHaveTextContent('All signals are healthy');
      expect(attention).toHaveTextContent('Searches are off for this station.');
    });

    it('still calls a station healthy while people accepted none of its runs', () => {
      searchReasons.mockReturnValue([
        {
          kind: 'no-runs-to-replay',
          blocking: true,
          severity: 'info',
          reason: 'No accepted runs to replay.',
          todo: 'Review and accept eligible work at this station.',
        },
      ]);

      renderAt('station_2');

      const attention = sectionTitled('What needs attention');
      expect(attention).toHaveTextContent('All signals are healthy');
      expect(attention).toHaveTextContent('No accepted runs to replay.');
    });

    it('keeps the shape of the activity while its config search status loads, and says nothing about health', () => {
      searchabilityPending.mockReturnValue(true);

      renderAt('station_2');

      expect(
        screen.getByRole('heading', { name: 'What needs attention' }),
      ).toBeInTheDocument();
      expect(screen.queryByText('No signal got worse')).not.toBeInTheDocument();
      expect(
        screen.queryByText('All signals are healthy'),
      ).not.toBeInTheDocument();
    });

    it('doesn’t call a station healthy while its config search status could not be loaded', () => {
      searchabilityFailing.mockReturnValue(500);

      renderAt('station_2');

      const attention = sectionTitled('What needs attention');
      expect(attention).toHaveTextContent(
        'Couldn’t load the station’s configuration search status.',
      );
      expect(attention).not.toHaveTextContent('All signals are healthy');
    });

    it('shows an open pattern about the station, linked, and does not call it healthy', () => {
      maintenance.mockReturnValue(COST_OUTLIER);

      renderAt('station_2');

      const open = within(
        screen.getByRole('list', { name: 'Open at this station' }),
      );

      expect(
        open.getByRole('link', { name: /49\.3× its baseline/ }),
      ).toHaveAttribute(
        'href',
        `${INSIGHTS}?tab=patterns&pattern=pattern_cost`,
      );
      expect(open.getByText('Waiting for the team')).toBeInTheDocument();
      expect(sectionTitled('What needs attention')).not.toHaveTextContent(
        'All signals are healthy',
      );
      expect(sectionTitled('What needs attention')).toHaveTextContent(
        'No signal got worse',
      );
    });

    it('shows a change test running at the station', () => {
      running.mockReturnValue(CHANGE_TEST);

      renderAt('station_2');

      const open = within(
        screen.getByRole('list', { name: 'Open at this station' }),
      );

      expect(open.getByText('Testing back-to-haiku-low')).toBeInTheDocument();
      expect(
        open.getByText(/replaying the live config, \$3\.44 of \$10\.00 spent$/),
      ).toBeInTheDocument();
      expect(sectionTitled('What needs attention')).not.toHaveTextContent(
        'All signals are healthy',
      );
    });

    it('says a search is calibrating the station, and a calibration outside a search, with what each spent (R10-10)', () => {
      running.mockReturnValue({
        ...CHANGE_TEST,
        search: { ...CHANGE_TEST.search, calibrating: true },
        calibration: {
          replayId: 'replay_calibration',
          startedAt: '2026-12-03T00:10:00.000Z',
          spent: { amount: 4.53, currency: 'USD' },
          ceiling: { amount: 6, currency: 'USD' },
          pausedAt: null,
          waiting: {
            work: 'judging',
            reason: 'no-pool-matches',
            since: '2026-12-03T00:20:00.000Z',
            quiet: null,
            image: null,
            until: null,
            harness: null,
          },
        },
      });

      renderAt('station_2');

      const open = within(
        screen.getByRole('list', { name: 'Open at this station' }),
      );

      expect(
        open.getByText(/calibrating the station, \$3\.44 of \$10\.00 spent$/),
      ).toBeInTheDocument();
      expect(open.getByText('Calibrating the station')).toBeInTheDocument();
      expect(open.getByText(/\$4\.53 of \$6\.00 spent$/)).toBeInTheDocument();
      expect(
        open.getByText(
          /Connect a compatible pool or host to start this judging run\./,
        ),
      ).toBeInTheDocument();
    });

    it('shows what a running search and check plan to replay, and whether the live config shows the pattern (R7-5)', () => {
      running.mockReturnValue(CHANGE_TEST);

      renderAt('station_2');

      const open = within(
        screen.getByRole('list', { name: 'Open at this station' }),
      );

      expect(
        open.getByText(
          '4 pattern tasks and 10 others, 2 repeats, up to 4 candidates. Estimated cost for 138 runs: $6.90. Judging cost unknown.',
        ),
      ).toBeInTheDocument();
      expect(
        open.getByText(
          'With the live configuration, the pattern appeared in 6 of 8 replays of affected tasks and 1 of 20 other replays.',
        ),
      ).toBeInTheDocument();
      expect(
        open.getByText(
          'Plan: 4 pattern tasks and 10 others, 1 repeat, live config 3 times, up to $10.00',
        ),
      ).toBeInTheDocument();
    });

    it('stops a running search or check once a person confirms (R7-5)', async () => {
      const user = userEvent.setup();
      running.mockReturnValue(CHANGE_TEST);

      renderAt('station_2');

      const open = within(
        screen.getByRole('list', { name: 'Open at this station' }),
      );
      const [searchStop, checkStop] = open.getAllByRole('button', {
        name: 'Stop',
      });

      await user.click(searchStop);
      await user.click(screen.getByRole('button', { name: 'Stop search' }));
      expect(stopRunning).toHaveBeenCalledWith(
        { kind: 'search', teamId: 'team_1', id: 'search_1' },
        expect.anything(),
      );

      await user.click(checkStop);
      await user.click(screen.getByRole('button', { name: 'Stop check' }));
      expect(stopRunning).toHaveBeenLastCalledWith(
        { kind: 'check', teamId: 'team_1', id: 'check_1' },
        expect.anything(),
      );
    });

    it('stops a calibration outside a search once a person confirms (R11-F5)', async () => {
      const user = userEvent.setup();
      running.mockReturnValue({
        search: null,
        checks: [],
        calibration: {
          replayId: 'replay_calibration',
          startedAt: '2026-12-03T00:10:00.000Z',
          spent: { amount: 4.53, currency: 'USD' },
          ceiling: { amount: 6, currency: 'USD' },
          pausedAt: null,
          waiting: null,
        },
      });

      renderAt('station_2');

      await user.click(
        within(
          screen.getByRole('list', { name: 'Open at this station' }),
        ).getByRole('button', { name: 'Stop' }),
      );
      expect(screen.getByText('Stop the calibration?')).toBeInTheDocument();
      await user.click(
        screen.getByRole('button', { name: 'Stop calibration' }),
      );
      expect(stopRunning).toHaveBeenLastCalledWith(
        {
          kind: 'calibration',
          teamId: 'team_1',
          stationId: 'station_2',
          id: 'replay_calibration',
        },
        expect.anything(),
      );
    });

    it('says when a stopped check’s baseline keeps running for another check (R9-5a)', async () => {
      const user = userEvent.setup();
      running.mockReturnValue(CHANGE_TEST);
      stopRunning.mockImplementationOnce((_input, options) =>
        options?.onSuccess?.('Its baseline keeps running for another check.'),
      );

      renderAt('station_2');

      const [, checkStop] = within(
        screen.getByRole('list', { name: 'Open at this station' }),
      ).getAllByRole('button', { name: 'Stop' });

      await user.click(checkStop);
      await user.click(screen.getByRole('button', { name: 'Stop check' }));
      expect(screen.getByRole('status')).toHaveTextContent(
        'Its baseline keeps running for another check.',
      );
    });

    it('shows the first 5 of a long list, waiting ones first, and all on request', async () => {
      const user = userEvent.setup();
      const [pattern] = COST_OUTLIER.patterns;
      maintenance.mockReturnValue({
        ...COST_OUTLIER,
        patterns: Array.from({ length: 8 }, (_, at) => ({
          ...pattern,
          id: `pattern_${at}`,
          summary: `Pattern ${at}`,
          state: at < 4 ? ('fixing' as const) : ('surfaced' as const),
        })),
      });

      renderAt('station_2');

      const rows = () =>
        within(
          screen.getByRole('list', { name: 'Open at this station' }),
        ).getAllByRole('link');

      expect(rows().map((row) => row.textContent)).toEqual([
        'Pattern 4',
        'Pattern 5',
        'Pattern 6',
        'Pattern 7',
        'Pattern 0',
      ]);

      await user.click(screen.getByRole('button', { name: 'Show all 8' }));

      expect(rows()).toHaveLength(8);

      await user.click(screen.getByRole('button', { name: 'Show fewer' }));

      expect(rows()).toHaveLength(5);
    });

    it('leaves out patterns about other stations and ones that are closed', () => {
      maintenance.mockReturnValue({
        ...COST_OUTLIER,
        patterns: [
          { ...COST_OUTLIER.patterns[0], stationIds: ['station_1'] },
          {
            ...COST_OUTLIER.patterns[0],
            id: 'pattern_done',
            state: 'resolved',
          },
        ],
      });

      renderAt('station_2');

      expect(
        screen.queryByRole('list', { name: 'Open at this station' }),
      ).not.toBeInTheDocument();
      expect(sectionTitled('What needs attention')).toHaveTextContent(
        'All signals are healthy',
      );
    });

    it('does not call the station healthy when its tests could not be loaded', () => {
      running.mockReturnValue(undefined);
      runningFailing.mockReturnValue(true);

      renderAt('station_2');

      const attention = sectionTitled('What needs attention');

      expect(attention).toHaveTextContent(
        'Couldn’t load the station’s patterns and tests.',
      );
      expect(attention).not.toHaveTextContent('All signals are healthy');
    });

    it('keeps Try again ready while the tests poll in the background', () => {
      running.mockReturnValue(undefined);
      runningFailing.mockReturnValue(true);
      runningFetching.mockReturnValue(true);

      renderAt('station_2');

      expect(
        within(sectionTitled('What needs attention')).getByRole('button', {
          name: 'Try again',
        }),
      ).toBeEnabled();
    });

    it('waits on Try again until the patterns and tests are fetched again', async () => {
      const user = userEvent.setup();
      let fetched = (): void => undefined;
      refetchRunning.mockReturnValue(
        new Promise((resolve) => {
          fetched = () => resolve(undefined);
        }),
      );
      running.mockReturnValue(undefined);
      runningFailing.mockReturnValue(true);

      renderAt('station_2');

      const again = within(sectionTitled('What needs attention')).getByRole(
        'button',
        { name: 'Try again' },
      );
      await user.click(again);

      expect(refetchRunning).toHaveBeenCalled();
      expect(again).toBeDisabled();

      fetched();

      await waitFor(() => expect(again).toBeEnabled());
    });

    it('does not call the station healthy while its patterns and tests load', () => {
      maintenance.mockReturnValue(undefined);
      running.mockReturnValue(undefined);

      renderAt('station_2');

      const attention = sectionTitled('What needs attention');

      expect(attention).toHaveTextContent('No signal got worse');
      expect(attention).not.toHaveTextContent('All signals are healthy');
    });

    it('keeps the open patterns it loaded when the tests could not be loaded', () => {
      maintenance.mockReturnValue(COST_OUTLIER);
      running.mockReturnValue(undefined);
      runningFailing.mockReturnValue(true);

      renderAt('station_2');

      expect(
        within(
          screen.getByRole('list', { name: 'Open at this station' }),
        ).getByRole('link', { name: /49\.3× its baseline/ }),
      ).toBeInTheDocument();
      expect(sectionTitled('What needs attention')).toHaveTextContent(
        'Couldn’t load the station’s patterns and tests.',
      );
    });

    it('hands the station to the agent when nothing needs attention', async () => {
      const user = userEvent.setup();
      renderAt('station_2');

      await user.click(
        within(sectionTitled('What needs attention')).getByRole('link', {
          name: 'Ask the agent',
        }),
      );

      expect(
        document.querySelector('[data-slot="handed-prompt"]'),
      ).toBeEmptyDOMElement();

      expect(
        JSON.parse(
          document.querySelector('[data-slot="handed-over"]')?.textContent ??
            '',
        ),
      ).toEqual({
        lineId: 'line_1',
        lineKey: 'default',
        lineName: 'Default',
        stationId: 'station_2',
        stationKey: 'spec',
        stationName: 'Spec',
      });
    });
  });

  describe('its config', () => {
    const properties = () =>
      within(screen.getByRole('complementary', { name: 'Properties' }));

    it('links to the pull request that brought the live config', () => {
      outcomes.mockReturnValue({
        ...OUTCOMES,
        groups: OUTCOMES.groups.map((group, at) =>
          at === 0
            ? {
                ...group,
                pullRequest: { url: 'https://github.com/acme/config/pull/42' },
              }
            : group,
        ),
      });

      renderAt('station_2', 'config');

      expect(
        screen.getByRole('link', { name: 'Pull request' }),
      ).toHaveAttribute('href', 'https://github.com/acme/config/pull/42');
    });

    it('offers no pull request where none brought the config', () => {
      renderAt('station_2', 'config');

      expect(
        screen.queryByRole('link', { name: 'Pull request' }),
      ).not.toBeInTheDocument();
    });

    it('says since when the config is live, with its fingerprint on hover', async () => {
      const user = userEvent.setup();
      renderAt('station_2', 'config');

      const live = htmlElement(
        document.querySelector('[data-slot="live-config"]'),
      );

      expect(live).toHaveTextContent('SinceOct 28');

      await user.hover(within(live).getByText('Oct 28'));

      expect(await screen.findByText('Config aaaaaaaa')).toBeInTheDocument();
    });

    it('lists the station’s alerts in the order they were written, one row each', () => {
      renderAt('station_2', 'config');

      const rows = within(
        screen.getByRole('list', { name: 'Alert rules' }),
      ).getAllByRole('listitem');

      expect(rows.map((each) => each.getAttribute('aria-label'))).toEqual([
        'Alerts when the sent-back rate rises 20 points or more over 20 runs',
        'Alerts when the cost per run goes above $2.00 over 10 runs',
        'Alerts when the accepted rate falls 10 points or more over 20 runs',
      ]);
      expect(rows[0]).toHaveTextContent(
        'Sent-back raterises 20 points or moreover 20 runs',
      );
    });

    it('shows no alerts where none are set', () => {
      renderAt('station_1', 'config');

      expect(
        screen.queryByRole('heading', { name: 'Alert rules' }),
      ).not.toBeInTheDocument();
    });

    it('shows the harness, model and effort the station runs on', () => {
      renderAt('station_2', 'config');

      expect(
        document.querySelector('[data-slot="station-agent"]'),
      ).toHaveTextContent('Claude Code');
      expect(properties().getByText('Sonnet')).toBeInTheDocument();
      expect(
        screen.getByRole('img', { name: 'Effort: High, 2 of 2' }),
      ).toBeInTheDocument();
    });

    it('says no agent works the station where no harness is set', () => {
      renderAt('station_1', 'config');

      expect(
        document.querySelector('[data-slot="station-agent"]'),
      ).toHaveTextContent('No agent');
    });

    it('shows the skills the station enables for its runs', () => {
      renderAt('station_2', 'config');

      expect(
        within(screen.getByRole('list', { name: 'Skills' }))
          .getAllByRole('listitem')
          .map((each) => each.textContent),
      ).toEqual(['our-migrations', 'grafana-dashboards']);
    });

    it('lists no skills where a station enables none', () => {
      renderAt('station_1', 'config');

      expect(
        screen.queryByRole('list', { name: 'Skills' }),
      ).not.toBeInTheDocument();
    });

    it('shows the tools of the station and of its skills', () => {
      renderAt('station_2', 'config');

      expect(
        within(screen.getByRole('list', { name: 'Tools' }))
          .getAllByRole('listitem')
          .map((each) => each.textContent),
      ).toEqual(['pull-request', 'grafana.search']);
    });

    it('lists no tools where a station has none', () => {
      renderAt('station_1', 'config');

      expect(
        screen.queryByRole('list', { name: 'Tools' }),
      ).not.toBeInTheDocument();
    });

    it('renders the prompt rather than its markdown, without letting it be written', () => {
      renderAt('station_2', 'config');

      expect(screen.getByLabelText('Agent prompt')).toHaveAttribute(
        'contenteditable',
        'false',
      );
      expect(screen.getByRole('heading', { name: 'Role' })).toBeInTheDocument();
      expect(screen.getByText('Sort the queue')).toBeInTheDocument();
      expect(screen.queryByText(/^## Role/)).not.toBeInTheDocument();
    });

    it('says so where a station has no prompt', () => {
      renderAt('station_1', 'config');

      expect(screen.getByText('No prompt.')).toBeInTheDocument();
    });

    it('asks the reference question, lists the claims and says when a replay passes', () => {
      renderAt('station_2', 'config');

      const judge = sectionTitled('Judge');

      expect(
        document.querySelector('[data-slot="reference-question"]'),
      ).toHaveTextContent(REFERENCE_QUESTION);
      expect(judge).toHaveTextContent(
        'The change does only what the spec requires',
      );
      expect(
        document.querySelector('[data-slot="pass-share"]'),
      ).toHaveTextContent(
        'The answer meets the question requirements and all claims',
      );
    });

    it('names who judges as a row of the judge’s list', () => {
      renderAt('station_2', 'config');

      const judgedBy = within(sectionTitled('Judge')).getByText('Judged by');

      expect(judgedBy.tagName).toBe('DT');
      expect(judgedBy.nextElementSibling).toHaveTextContent(
        /^claude-opus-5-5 \(high\) on profile careful$/,
      );
    });

    it('says under the judge when the station needs runs people sent back to calibrate (R10-17)', () => {
      sentBackNote.mockReturnValue(
        'Calibration needs 5 runs people sent back; this station has 0.',
      );
      renderAt('station_2', 'config');

      expect(
        document.querySelector('[data-slot="calibration-note"]'),
      ).toHaveTextContent(
        'Calibration needs 5 runs people sent back; this station has 0.',
      );
    });

    it('says nothing about calibration on the judge when the station needs no runs sent back', () => {
      renderAt('station_2', 'config');

      expect(
        document.querySelector('[data-slot="calibration-note"]'),
      ).not.toBeInTheDocument();
    });

    it('asks only the reference question where the station has no claims', () => {
      renderAt('station_1', 'config');

      const judge = sectionTitled('Judge');

      expect(judge).toHaveTextContent(REFERENCE_QUESTION);
      expect(
        document.querySelector('[data-slot="pass-share"]'),
      ).not.toBeInTheDocument();
      expect(within(judge).queryByText('Claims')).not.toBeInTheDocument();
    });

    it('says how often Spotlight improves the station and what a search costs, with the rest on hover', async () => {
      const user = userEvent.setup();
      renderAt('station_2', 'config');

      const improvement = htmlElement(
        document.querySelector('[data-slot="search-policy"]'),
      );

      expect(improvement).toHaveTextContent(
        'SearchesEvery 7 daysBudgetUp to $10 a search',
      );

      await user.hover(
        htmlElement(
          sectionTitled('Automatic improvement').querySelector(
            'svg.lucide-info',
          )?.parentElement,
        ),
      );

      expect(await screen.findByText('Cooldown')).toBeInTheDocument();
    });

    it('shows no automatic improvement at the ends of the line', () => {
      for (const end of ['station_0', 'station_3']) {
        const { unmount } = renderAt(end);

        expect(
          document.querySelector('[data-slot="search-policy"]'),
        ).not.toBeInTheDocument();
        unmount();
      }
    });

    it('says automatic improvement is off where it is off', () => {
      renderAt('station_1', 'config');

      expect(
        document.querySelector('[data-slot="search-policy"]'),
      ).toHaveTextContent('SearchesOff');
    });

    it('names the line of the station and its repositories', () => {
      renderAt('station_2', 'config');

      expect(properties().getByText('Default')).toBeInTheDocument();
      expect(
        properties().getByRole('link', { name: 'usespotlightai/spotlight' }),
      ).toBeInTheDocument();
      expect(properties().queryByText(/replay_check/)).not.toBeInTheDocument();
    });
  });
});
