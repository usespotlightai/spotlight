import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PatternReview } from '@/components/features/maintenance/PatternReview';
import type {
  PatternFromCorrectionsResponseDto,
  PatternFromUsageResponseDto,
  UsageWaitingFor,
} from '@/lib/api';
import type {
  AddressedCorrections,
  Correction,
  Pattern,
  PatternDetail,
} from '@/lib/maintenance';

const found = {
  data: undefined as PatternDetail | undefined,
  isPending: false,
  isFetching: false,
  errorUpdateCount: 0,
  error: null as Error | null,
  refetch: vi.fn(),
};
const draft = {
  data: {
    title: 'Stop a repeated correction: Agents read optional settings',
    description: 'People corrected the agents on this line 3 times.',
    stationId: 'station_build',
    addressed: null as AddressedCorrections | null,
    stations: [
      { id: 'station_spec', name: 'Spec', delivers: 'itself', note: null },
      {
        id: 'station_build',
        name: 'Implementation',
        delivers: 'itself',
        note: null,
      },
      {
        id: 'station_glossary',
        name: 'Glossary',
        delivers: 'never',
        note: "Glossary can't open pull requests, nor can any station it hands to.",
      },
    ],
  },
  isPending: false,
  isFetching: false,
  errorUpdateCount: 0,
  error: null,
  refetch: vi.fn(),
};
const decide: {
  mutate: ReturnType<typeof vi.fn>;
  mutateAsync: ReturnType<typeof vi.fn>;
  isPending: boolean;
  isError: boolean;
  error: Error | null;
  variables: undefined;
} = {
  mutate: vi.fn(),
  mutateAsync: vi.fn(async () => undefined),
  isPending: false,
  isError: false,
  error: null,
  variables: undefined,
};

const unlink = vi.hoisted(() => ({
  mutate: vi.fn(),
  isPending: false,
  isError: false,
  error: null,
}));

const openLeft = vi.hoisted(() => ({
  mutate: vi.fn(),
  isPending: false,
  isSuccess: false,
  isError: false,
  error: null,
}));

const runningAt = vi.hoisted(() => ({
  data: undefined as unknown,
}));

vi.mock('@/hooks/api/useStationRunningReplays', () => ({
  useStationRunningReplays: () => runningAt,
}));

vi.mock('@/hooks/api/useMaintenance', () => ({
  usePattern: () => found,
  usePatternTaskDraft: () => draft,
  useDecidePattern: () => decide,
  useUnlinkPattern: () => unlink,
  useOpenLeftCandidatePullRequest: () => openLeft,
}));

const FILES_TO = {
  codebase: 'task',
  station: 'search',
  process: 'memory',
  memory: 'memory-change',
} as const;

const pattern = (
  over: Partial<PatternFromCorrectionsResponseDto>,
): PatternFromCorrectionsResponseDto => ({
  id: 'pattern_1',
  lineId: 'line_1',
  key: 'missing-null-check',
  summary: 'Agents read optional settings without a null check',
  type: 'codebase',
  source: 'corrections',
  state: 'surfaced',
  rank: 1,
  seen: 3,
  tasks: 2,
  recentSeen: 3,
  recentTasks: 2,
  lastSeenAt: '2026-11-27T10:00:00.000Z',
  surfacedAt: '2026-11-27T10:00:00.000Z',
  fixingSince: null,
  searchEnd: null,
  searchRefusal: null,
  searchBlock: null,
  searchPullRequest: null,
  configFix: null,
  fixRevert: null,
  handBack: null,
  fixProofs: [],
  dismissedUntil: null,
  dismissedReason: null,
  verdictWait: null,
  outsideChange: null,
  changeVerdict: null,
  route: null,
  filesTo: FILES_TO[over.type ?? 'codebase'],
  stationIds: ['station_build'],
  link: null,
  linked: [],
  linkRoute: null,
  waitingReason: null,
  merges: [],
  threshold: { seen: 3, tasks: 2, withinDays: 14 },
  historyCheck: null,
  fix: null,
  addressed: null,
  ...over,
});

const usage = (
  over: Partial<PatternFromUsageResponseDto> = {},
): PatternFromUsageResponseDto => ({
  id: 'pattern_1',
  lineId: 'line_1',
  key: 'usage:cost-outlier:station_build',
  summary:
    'Implementation costs $0.84 per accepted run, 2.6× its baseline of $0.32',
  type: 'station',
  source: 'usage',
  detector: 'cost-outlier',
  stationId: 'station_build',
  state: 'surfaced',
  rank: 1.3125,
  seen: 10,
  tasks: 4,
  recentSeen: 10,
  recentTasks: 4,
  lastSeenAt: '2026-11-27T10:00:00.000Z',
  surfacedAt: '2026-11-27T11:00:00.000Z',
  fixingSince: null,
  searchEnd: null,
  searchRefusal: null,
  searchBlock: null,
  searchPullRequest: null,
  configFix: null,
  fixRevert: null,
  handBack: null,
  fixProofs: [],
  dismissedUntil: null,
  dismissedReason: null,
  verdictWait: null,
  outsideChange: null,
  changeVerdict: null,
  route: null,
  filesTo: 'search',
  stationIds: ['station_build'],
  link: null,
  linked: [],
  linkRoute: null,
  waitingReason: null,
  merges: [],
  settling: null,
  finding: {
    prose: null,
    proposal: null,
    facts: [
      {
        label: 'Cost per successful run',
        value: '$0.84 over the last 10 runs',
      },
      { label: 'Baseline', value: '$0.32 over the 30 runs before' },
    ],
    examples: [
      {
        runId: 'run_costly',
        taskTitle: null,
        beganAt: '2026-11-27T09:00:00.000Z',
        note: '$3.10, accepted',
        output: null,
        failedTests: [],
      },
    ],
  },
  ...over,
});

const correction: Correction = {
  id: 'correction_1',
  taskId: 'task_1',
  source: 'review-comment',
  text: 'The timeout can be **null** here.',
  repository: 'acme/api',
  path: 'src/settings.ts',
  lineStart: 41,
  lineEnd: 44,
  before: null,
  after: null,
  at: '2026-11-27T10:00:00.000Z',
  checked: 'caught',
};

const showing = (
  shown: Pattern,
  filingBlock: PatternDetail['filingBlock'] = null,
  fixLandedAgain: PatternDetail['fixLandedAgain'] = null,
  mayChange = true,
) => {
  found.data =
    shown.source === 'corrections'
      ? {
          source: 'corrections',
          pattern: shown,
          corrections: [correction],
          filingBlock,
          mayChange,
          fixLandedAgain,
        }
      : {
          source: 'usage',
          pattern: shown,
          filingBlock,
          mayChange,
          fixLandedAgain,
        };
  return render(
    <MemoryRouter>
      <PatternReview slug="acme" teamId="team_1" patternId="pattern_1" />
    </MemoryRouter>,
  );
};

beforeEach(() => {
  found.errorUpdateCount = 0;
  found.error = null;
  draft.data.addressed = null;
  decide.mutate.mockReset();
  decide.mutateAsync.mockClear();
  decide.isError = false;
  decide.error = null;
});

// Other status regions render beside the warning, so find it by its words.
const addressedWarning = () =>
  screen
    .queryAllByRole('status')
    .find((each) => each.textContent.includes(' addressed ')) ?? null;

const theAddressedWarning = (): HTMLElement => {
  const warning = addressedWarning();
  if (warning === null) {
    throw new Error('No warning that a merged change possibly fixed it');
  }
  return warning;
};

describe('PatternReview', () => {
  it('shows the patterns filed with it and why, and lets a person unlink one (R7-7)', async () => {
    const reason = 'Same failing command, bash, on the same tasks';
    showing(
      usage({
        linked: [
          {
            id: 'pattern_loop',
            summary: 'Glossary runs repeat bash up to 4 times in a row',
            state: 'surfaced',
            reason,
            lead: false,
          },
        ],
      }),
    );

    const links = screen.getByText('Filed together with').closest('section');
    if (!links) {
      throw new Error('No section of linked patterns');
    }
    expect(within(links).getByText(`Linked: ${reason}`)).toBeInTheDocument();

    await userEvent.click(
      within(links).getByRole('button', { name: 'Unlink' }),
    );
    expect(unlink.mutate).toHaveBeenCalledWith({
      teamId: 'team_1',
      patternId: 'pattern_loop',
    });
  });

  it('tells a person who is not on the team that they cannot dismiss or unlink it', () => {
    showing(
      usage({
        linked: [
          {
            id: 'pattern_loop',
            summary: 'Glossary runs repeat bash up to 4 times in a row',
            state: 'surfaced',
            reason: null,
            lead: false,
          },
        ],
      }),
      'may-not-file',
      null,
      false,
    );

    for (const [name, what] of [
      ['Dismiss', 'dismiss'],
      ['Unlink', 'unlink'],
    ] as const) {
      expect(
        screen.getByRole('button', {
          name,
          description: `Only members of the team and workspace admins can ${what} its patterns.`,
        }),
      ).toBeDisabled();
    }
  });

  it('says where a link goes and why: one station search, when a cause is in the station config (R9)', () => {
    const route =
      'One station search, since one cause is in the station config';
    showing(
      usage({
        filesTo: 'search',
        linkRoute: route,
        waitingReason: null,
        linked: [
          {
            id: 'pattern_loop',
            summary: 'Glossary runs repeat bash up to 4 times in a row',
            state: 'surfaced',
            reason: null,
            lead: true,
          },
        ],
      }),
    );

    const links = screen.getByText('Filed together with').closest('section');
    if (!links) {
      throw new Error('No section of linked patterns');
    }
    expect(within(links).getByText(route)).toBeInTheDocument();
    expect(
      screen.queryByText(/so a station search fixes it, not a task/),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Search the station' }),
    ).toBeInTheDocument();
  });

  it('shows the patterns merged into it and why', () => {
    showing(
      pattern({
        merges: [
          {
            summary: 'Entry placed outside docs/glossary/',
            reason: 'Sorted from the same correction',
            at: '2026-11-27T10:00:00.000Z',
          },
        ],
      }),
    );

    expect(screen.getByText('Merged in')).toBeInTheDocument();
    expect(
      screen.getByText('Sorted from the same correction'),
    ).toBeInTheDocument();
  });

  it('shows the corrections behind a pattern', () => {
    showing(pattern({}));

    expect(screen.getByText('3 corrections on 2 tasks')).toBeInTheDocument();
    const said = screen.getByRole('textbox', {
      name: /^Review comment, /,
    });

    expect(said).toHaveTextContent('The timeout can be null here.');
    expect(within(said).getByText('null').tagName).toBe('STRONG');
    expect(screen.getByText('src/settings.ts:41-44')).toBeInTheDocument();
    expect(screen.getByText('Caught by the new check')).toBeInTheDocument();
  });

  it('leaves out the state, the detector and the cause of a pattern that waits for the team', () => {
    showing(usage());

    const facts = screen.getAllByRole('term').map((term) => term.textContent);

    expect(facts).not.toContain('State');
    expect(facts).not.toContain('Found by');
    expect(facts).not.toContain('Cause');
  });

  it('shows the evidence before the decision', () => {
    showing(usage());

    const finding = screen.getByRole('heading', { name: 'What the runs show' });
    const dismiss = screen.getByRole('button', { name: 'Dismiss' });

    expect(
      finding.compareDocumentPosition(dismiss) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('shows what the runs of a usage pattern show, and its costliest runs', () => {
    showing(usage());

    expect(screen.getByText('10 runs on 4 tasks')).toBeInTheDocument();
    expect(
      screen.getByText('$0.32 over the 30 runs before'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^Run on / })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/runs/run_costly',
    );
    expect(screen.getByText('$3.10, accepted')).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Corrections' }),
    ).not.toBeInTheDocument();
  });

  it('reads a usage finding as text, with the change it proposes last', () => {
    showing(
      usage({
        detector: 'slow-setup',
        finding: {
          proposal: 'Make setup faster',
          prose: {
            headline:
              'Implementation runs spend more than 50% of their time in setup',
            paragraphs: [
              [
                { kind: 'text', text: 'Setup takes ', icon: null },
                { kind: 'value', text: '2m 41s', icon: null },
                { kind: 'text', text: ' of a run at ', icon: null },
                {
                  kind: 'station',
                  text: 'Implementation',
                  icon: { position: 3, count: 5, color: '#edc12b' },
                },
                { kind: 'text', text: '.', icon: null },
              ],
            ],
            share: { part: 'Setup', rest: 'Rest of the run', percent: 64 },
            proposal: [
              { kind: 'text', text: 'Make the ', icon: null },
              { kind: 'value', text: 'install', icon: null },
              { kind: 'text', text: ' step faster.', icon: null },
            ],
            examplesLead: 'Slowest runs',
          },
          facts: [{ label: 'Setup time', value: '2m 41s per run, median' }],
          examples: [
            {
              runId: 'run_webhooks',
              taskTitle: 'Sign webhook payloads',
              beganAt: '2026-11-27T09:00:00.000Z',
              note: 'Setup took 4m 2s of 5m 10s, 78%',
              output: null,
              failedTests: [],
            },
            {
              runId: 'run_billing',
              taskTitle: null,
              beganAt: '2026-11-27T10:00:00.000Z',
              note: 'Setup took 3m 48s of 6m 1s, 63%',
              output: null,
              failedTests: [],
            },
          ],
        },
      }),
    );

    const finding = screen.getByText(/^Setup takes/);

    expect(finding).toHaveTextContent(
      'Setup takes 2m 41s of a run at Implementation.',
    );
    expect(screen.getByText('2m 41s')).toHaveClass('text-foreground');
    expect(
      screen.getByRole('img', { name: 'Setup 64%, Rest of the run 36%' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/^Slowest runs:/)).toHaveTextContent(
      /^Slowest runs: Sign webhook payloads and Run on .+\.$/,
    );
    expect(
      screen.getByRole('link', { name: 'Sign webhook payloads' }),
    ).toHaveAttribute('href', '/w/acme/team/team_1/runs/run_webhooks');
    expect(screen.getByText(/^Make the/)).toHaveTextContent(
      'Make the install step faster.',
    );
    expect(screen.queryByText('Setup time')).not.toBeInTheDocument();
  });

  it('tells apart two example runs on the one task by when they ran', () => {
    const example = (runId: string, beganAt: string) => ({
      runId,
      taskTitle: 'Billing export',
      beganAt,
      note: '$1.10, accepted',
      output: null,
      failedTests: [],
    });

    showing(
      usage({
        finding: {
          proposal: null,
          prose: {
            headline: 'Implementation runs cost 2.6 times their baseline',
            paragraphs: [
              [{ kind: 'text', text: 'Runs cost more.', icon: null }],
            ],
            share: null,
            proposal: null,
            examplesLead: 'Most expensive runs',
          },
          facts: [],
          examples: [
            example('run_first', '2026-11-27T09:00:00.000Z'),
            example('run_second', '2026-11-28T09:00:00.000Z'),
          ],
        },
      }),
    );

    const names = screen
      .getAllByRole('link', { name: /^Billing export, Run on / })
      .map((each) => each.textContent);

    expect(names).toHaveLength(2);
    expect(new Set(names).size).toBe(2);
  });

  it('lists the example runs of a finding read as text when they quote what a run printed', () => {
    showing(
      usage({
        detector: 'failing-tool-call',
        finding: {
          proposal: null,
          prose: {
            headline: 'Implementation runs fail bash on 6 tasks',
            paragraphs: [[{ kind: 'text', text: 'Runs fail.', icon: null }]],
            share: null,
            proposal: null,
            examplesLead: 'Runs that failed',
          },
          facts: [],
          examples: [
            {
              runId: 'run_bash',
              taskTitle: 'Billing export',
              beganAt: '2026-11-27T09:00:00.000Z',
              note: 'Failed, then 3 more steps',
              output: 'No such tool available: bash',
              failedTests: [],
            },
          ],
        },
      }),
    );

    expect(
      screen.getByRole('heading', { name: 'Runs that failed' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Billing export' }),
    ).toHaveAttribute('href', '/w/acme/team/team_1/runs/run_bash');
    expect(
      screen.getByText('No such tool available: bash'),
    ).toBeInTheDocument();
  });

  it('shows the failed tests of a check that fails after hand-over, and why they failed', () => {
    showing(
      usage({
        detector: 'checks-after-hand-over',
        type: 'codebase',
        filesTo: 'task',
        finding: {
          prose: null,
          proposal: 'Find out why the same tests fail on different tasks',
          facts: [{ label: 'Check', value: 'npm test' }],
          examples: [
            {
              runId: 'run_check',
              taskTitle: null,
              beganAt: '2026-11-27T09:00:00.000Z',
              note: 'Failed after hand-over',
              output:
                'FAIL test/db.test.ts > migrates an old db\nTestTimeoutError: Test timed out in 5000ms.',
              failedTests: ['test/db.test.ts > migrates an old db'],
            },
          ],
        },
      }),
    );

    expect(
      within(screen.getByRole('list', { name: 'Failed tests' })).getByText(
        'test/db.test.ts > migrates an old db',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/TestTimeoutError: Test timed out in 5000ms\./),
    ).toBeInTheDocument();
  });

  it('lists no failed tests and quotes no output for a run that has none', () => {
    showing(usage());

    expect(
      screen.queryByRole('list', { name: 'Failed tests' }),
    ).not.toBeInTheDocument();
    expect(document.querySelector('pre')).toBeNull();
  });

  it('sends a usage pattern to a search of its station', async () => {
    showing(usage());

    await userEvent.click(
      screen.getByRole('button', { name: 'Search the station' }),
    );

    expect(decide.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ decision: 'file' }),
    );
  });

  it('says in one sentence why the station refused its search (R7-5)', () => {
    decide.isError = true;
    decide.error = new Error(
      'The pattern cannot be filed: A config pull request for the station is open. A person must merge or close it first.',
    );
    showing(usage());

    expect(screen.getByRole('alert')).toHaveTextContent(
      /^A config pull request for the station is open\.$/,
    );
  });

  it('says why the station refused the search Spotlight asked for, and offers no search it would refuse (R11-P3-24)', () => {
    showing(
      usage({
        waitingReason:
          'Search is off for the station in the Terraform of the line.',
      }),
      'search-refused',
    );

    expect(
      screen.getByText(
        'Search is off for the station in the Terraform of the line.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Search the station' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeEnabled();
  });

  it('says what the station search of a pattern is doing and what it spent, judging included (R10-10)', () => {
    runningAt.data = {
      search: {
        searchId: 'search_1',
        trigger: 'request',
        state: 'seeding',
        calibrating: true,
        startedAt: '2026-12-03T00:15:00.000Z',
        requested: [],
        spent: { amount: 4.53, currency: 'USD' },
        ceiling: { amount: 12, currency: 'USD' },
        plan: {
          patternTasks: 3,
          otherTasks: 21,
          heldOutTasks: 8,
          repeats: 1,
          seedRepeats: 3,
          candidates: 6,
          runs: 184,
          expected: { amount: 6.71, currency: 'USD' },
        },
        pattern: null,
        ladder: [],
      },
      calibration: null,
      checks: [],
    };
    const bySearch = {
      state: 'fixing',
      route: {
        kind: 'search',
        taskId: null,
        proposalId: null,
        revisionId: null,
        retirementId: null,
        pullRequest: null,
      },
    } as const;
    const progress = 'Calibrating the station, $4.53 of $12.00 spent';
    const searched = showing(usage(bySearch));

    expect(screen.getByText(progress)).toBeInTheDocument();
    searched.unmount();

    // Once its search fixed it, what the station searches now is for another pattern.
    showing(usage({ ...bySearch, fixingSince: '2026-11-28T10:00:00.000Z' }));

    expect(screen.queryByText(progress)).toBeNull();
    runningAt.data = undefined;
  });

  it('links the config pull request its station search opened, while the team has not merged it (R10-28)', () => {
    showing(
      usage({
        state: 'fixing',
        route: {
          kind: 'search',
          taskId: null,
          proposalId: null,
          revisionId: null,
          retirementId: null,
          pullRequest: null,
        },
        searchPullRequest: {
          pullRequest: 'https://github.com/acme/config/pull/573',
          number: 573,
        },
      }),
    );

    expect(
      screen.getByRole('link', { name: 'Pull request 573 in acme/config' }),
    ).toHaveAttribute('href', 'https://github.com/acme/config/pull/573');
    expect(
      screen.getByText(
        /Waiting for the team to merge the configuration change/,
      ),
    ).toBeInTheDocument();
  });

  it('says what a fixed usage pattern waits for before it settles', () => {
    const fixing = {
      state: 'fixing',
      fixingSince: '2026-11-28T10:00:00.000Z',
      route: {
        kind: 'search',
        taskId: null,
        proposalId: null,
        revisionId: null,
        retirementId: null,
        pullRequest: null,
      },
    } as const;
    const settled = (runs: number, waitingFor: UsageWaitingFor) =>
      showing(
        usage({
          ...fixing,
          settling: {
            window: 'runs',
            runs,
            needs: 10,
            waitingFor,
            everyRunCountsAt: '2026-12-12T10:00:00.000Z',
          },
        }),
      );
    const says = (runs: number, waitingFor: UsageWaitingFor, text: string) => {
      const view = settled(runs, waitingFor);
      expect(screen.getByText(text)).toBeInTheDocument();
      view.unmount();
    };

    says(0, 'runs-on-new-config', 'Fixed, waiting for runs on a new config');
    says(4, 'runs-on-new-config', 'Fixed, 4 of 10 runs on the new config');
    says(3, 'runs', 'Fixed, 3 of 10 runs since the fix');
    says(10, 'another-task', 'Fixed, waiting for runs on another task');
    says(0, 'time', 'Fixed, counting runs from Dec 12');
  });

  it('says a slow setup shown to the team counts the runs since then, not since a fix', () => {
    const shown = (runs: number, waitingFor: UsageWaitingFor) =>
      showing(
        usage({
          type: 'process',
          detector: 'slow-setup',
          filesTo: 'team',
          state: 'fixing',
          fixingSince: '2026-11-28T10:00:00.000Z',
          route: {
            kind: 'team',
            taskId: null,
            proposalId: null,
            revisionId: null,
            retirementId: null,
            pullRequest: null,
          },
          settling: {
            window: 'runs',
            runs,
            needs: 10,
            waitingFor,
            everyRunCountsAt: '2026-12-12T10:00:00.000Z',
          },
        }),
      );
    const says = (runs: number, waitingFor: UsageWaitingFor, text: string) => {
      const view = shown(runs, waitingFor);
      expect(screen.getByText(text)).toBeInTheDocument();
      view.unmount();
    };

    says(0, 'runs', 'Shown to the team, waiting for runs');
    says(3, 'runs', 'Shown to the team, 3 of 10 runs since then');
    says(0, 'runs-on-new-config', 'Shown to the team, waiting for runs');
  });

  it('shows a hand-off bounce with the change it proposes, settling from when it surfaced, and lets the team dismiss it', async () => {
    showing(
      usage({
        key: 'usage:hand-off-bounce:station_build:station_review',
        summary:
          'Review sent work from Implementation back on 3 tasks in the last 14 days',
        type: 'process',
        detector: 'hand-off-bounce',
        filesTo: 'team',
        state: 'fixing',
        fixingSince: '2026-11-28T10:00:00.000Z',
        route: {
          kind: 'team',
          taskId: null,
          proposalId: null,
          revisionId: null,
          retirementId: null,
          pullRequest: null,
        },
        settling: {
          window: 'time',
          runs: 0,
          tasks: 0,
          settlesAt: '2026-12-12T10:00:00.000Z',
        },
        seen: 4,
        tasks: 3,
        finding: {
          prose: null,
          proposal:
            'Agree on what work from Implementation must have before Review takes it',
          facts: [{ label: 'Sent back by', value: 'Review' }],
          examples: [
            {
              runId: 'run_review',
              taskTitle: null,
              beganAt: '2026-11-27T10:00:00.000Z',
              note: '“## Review: **The migration is missing.** Add `0042_retry.sql`…”',
              output: null,
              failedTests: [],
            },
          ],
        },
      }),
    );

    expect(
      screen.getByText(
        'Agree on what work from Implementation must have before Review takes it',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^Run on / })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/runs/run_review',
    );
    expect(
      screen.getByText(
        '“Review: The migration is missing. Add 0042_retry.sql…”',
      ),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));

    expect(decide.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ decision: 'dismiss' }),
    );
  });

  it('says a hand-off bounce was shown to the team and when it settles', () => {
    const taken = (runs: number, tasks: number) =>
      showing(
        usage({
          type: 'process',
          detector: 'hand-off-bounce',
          filesTo: 'team',
          state: 'fixing',
          fixingSince: '2026-11-28T10:00:00.000Z',
          route: {
            kind: 'team',
            taskId: null,
            proposalId: null,
            revisionId: null,
            retirementId: null,
            pullRequest: null,
          },
          settling: {
            window: 'time',
            runs,
            tasks,
            settlesAt: '2026-12-12T10:00:00.000Z',
          },
        }),
      );

    const view = taken(0, 0);
    expect(
      screen.getByText('Shown to the team, settles on Dec 12'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: /Shown to the team/ }),
    ).toBeNull();
    view.unmount();

    taken(1, 1);
    expect(
      screen.getByText(
        'Shown to the team, settles on Dec 12, seen again in 1 run on 1 task since',
      ),
    ).toBeInTheDocument();
  });

  it('says when a fixed check after hand-over settles, and how often it was seen since the fix', () => {
    const fixed = (runs: number, tasks: number) =>
      showing(
        usage({
          state: 'fixing',
          type: 'codebase',
          detector: 'checks-after-hand-over',
          filesTo: 'task',
          fixingSince: '2026-11-28T10:00:00.000Z',
          route: {
            kind: 'task',
            taskId: 'task_fix',
            proposalId: null,
            revisionId: null,
            retirementId: null,
            pullRequest: null,
          },
          settling: {
            window: 'time',
            runs,
            tasks,
            settlesAt: '2026-12-12T10:00:00.000Z',
          },
        }),
      );

    const quiet = fixed(0, 0);
    expect(screen.getByText('Fixed, settles on Dec 12')).toBeInTheDocument();
    quiet.unmount();

    fixed(3, 2);
    expect(
      screen.getByText(
        'Fixed, settles on Dec 12, seen again in 3 runs on 2 tasks since',
      ),
    ).toBeInTheDocument();
  });

  it('shows the task before it files a codebase pattern, and files it as it stands', async () => {
    showing(pattern({}));

    await userEvent.click(screen.getByRole('button', { name: 'File a task' }));

    const dialog = await screen.findByRole('dialog', { name: 'File a task' });
    expect(
      within(dialog).getByRole('textbox', { name: 'Task title' }),
    ).toHaveValue('Stop a repeated correction: Agents read optional settings');
    expect(
      within(dialog).getByText(
        'People corrected the agents on this line 3 times.',
      ),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole('button', { name: 'Station: Implementation' }),
    ).toBeInTheDocument();
    expect(decide.mutate).not.toHaveBeenCalled();

    await userEvent.click(
      within(dialog).getByRole('button', { name: 'File the task' }),
    );

    expect(decide.mutateAsync).toHaveBeenCalledWith({
      slug: 'acme',
      teamId: 'team_1',
      patternId: 'pattern_1',
      decision: 'file',
      task: {
        title: 'Stop a repeated correction: Agents read optional settings',
        stationId: 'station_build',
      },
    });
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
  });

  it('offers to file a watched pattern of corrections now, with its count towards surfacing, and no dismissal', async () => {
    showing(
      pattern({
        state: 'watching',
        seen: 2,
        tasks: 2,
        recentSeen: 2,
        recentTasks: 2,
        surfacedAt: null,
      }),
    );

    expect(
      screen.getByText(
        'Monitoring 2 of 3 corrections across 2 of 2 tasks in 14 days',
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Dismiss' }),
    ).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'File a task' }));

    expect(
      await screen.findByRole('dialog', { name: 'File a task' }),
    ).toBeInTheDocument();
  });

  it('warns that a merged change possibly fixed the correction, and in the task it would file', async () => {
    const addressed = {
      corrections: 1,
      pullRequest: 'https://github.com/acme/api/pull/135',
      tasksSince: 5,
    };
    draft.data.addressed = addressed;
    showing(
      pattern({
        state: 'watching',
        seen: 1,
        tasks: 1,
        recentSeen: 1,
        recentTasks: 1,
        surfacedAt: null,
        addressed,
      }),
    );

    const warning = theAddressedWarning();
    expect(warning).toHaveTextContent(
      '#135 addressed this correction. No repeat corrections in the 5 tasks merged since then. Before filing, check whether #135 fixed the underlying issue.',
    );
    expect(
      within(warning).getAllByRole('link', {
        name: 'Pull request 135 in acme/api',
      })[0],
    ).toHaveAttribute('href', 'https://github.com/acme/api/pull/135');

    await userEvent.click(screen.getByRole('button', { name: 'File a task' }));
    const dialog = await screen.findByRole('dialog', { name: 'File a task' });

    expect(within(dialog).getByRole('status')).toHaveTextContent(
      '#135 addressed this correction',
    );
  });

  it('counts several corrections on the one task', () => {
    showing(
      pattern({
        addressed: {
          corrections: 2,
          pullRequest: 'https://github.com/acme/api/pull/7',
          tasksSince: 3,
        },
      }),
    );

    expect(theAddressedWarning()).toHaveTextContent(
      '#7 addressed these 2 corrections. No repeat corrections in the 3 tasks merged since then.',
    );
  });

  it('warns about nothing when the pattern was not possibly fixed', () => {
    showing(pattern({}));

    expect(addressedWarning()).toBeNull();
  });

  it('offers nothing for a watched usage pattern', () => {
    showing(usage({ state: 'watching' }));

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('files the task with the title and station a person chose', async () => {
    showing(pattern({}));

    await userEvent.click(screen.getByRole('button', { name: 'File a task' }));
    const dialog = await screen.findByRole('dialog', { name: 'File a task' });
    const title = within(dialog).getByRole('textbox', { name: 'Task title' });
    await userEvent.clear(title);
    await userEvent.type(title, 'Fix the flaky migration tests');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Station: Implementation' }),
    );
    await userEvent.click(
      await screen.findByRole('menuitemradio', { name: 'Spec' }),
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'File the task' }),
    );

    expect(decide.mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        task: {
          title: 'Fix the flaky migration tests',
          stationId: 'station_spec',
        },
      }),
    );
  });

  it('says why a station cannot take the task, and does not file it there (R7-6)', async () => {
    showing(pattern({}));

    await userEvent.click(screen.getByRole('button', { name: 'File a task' }));
    const dialog = await screen.findByRole('dialog', { name: 'File a task' });
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Station: Implementation' }),
    );
    await userEvent.click(
      await screen.findByRole('menuitemradio', { name: 'Glossary' }),
    );

    expect(
      within(dialog).getByText(/Glossary can't open pull requests/),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole('button', { name: 'File the task' }),
    ).toBeDisabled();
  });

  it('keeps the task open and says why when filing is refused', async () => {
    decide.mutateAsync.mockRejectedValueOnce(
      new Error('Each maintenance slot on this line is taken.'),
    );
    showing(pattern({}));

    await userEvent.click(screen.getByRole('button', { name: 'File a task' }));
    const dialog = await screen.findByRole('dialog', { name: 'File a task' });
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'File the task' }),
    );

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Each maintenance slot on this line is taken.',
    );
  });

  it('files nothing when the person cancels the task', async () => {
    showing(pattern({}));

    await userEvent.click(screen.getByRole('button', { name: 'File a task' }));
    const dialog = await screen.findByRole('dialog', { name: 'File a task' });
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Cancel' }),
    );

    expect(decide.mutateAsync).not.toHaveBeenCalled();
    expect(decide.mutate).not.toHaveBeenCalled();
  });

  it('says in one sentence why a surfaced pattern waits when nothing routes it (R11-P3-22)', () => {
    showing(
      pattern({
        waitingReason:
          'The line does not file tasks by itself, so it waits for you to file one.',
      }),
    );

    expect(
      screen.getByText(
        'The line does not file tasks by itself, so it waits for you to file one.',
      ),
    ).toBeInTheDocument();
  });

  it('says why a pattern cannot be filed while every maintenance slot is taken', () => {
    showing(pattern({}), 'slots-full');

    const file = screen.getByRole('button', { name: 'File a task' });

    expect(file).toBeDisabled();
    expect(file).toHaveAccessibleDescription(
      'All maintenance slots on this line are full. You can file again when a maintenance task finishes.',
    );
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeEnabled();
  });

  it.each(['codebase', 'station'] as const)(
    'tells a person who is not on the team that they cannot file a %s pattern',
    (type) => {
      showing(pattern({ type }), 'may-not-file');

      expect(
        screen.getByRole('button', {
          description:
            'Only members of the team and workspace admins can file its patterns.',
        }),
      ).toBeDisabled();
    },
  );

  it('sends a station pattern to a station search, saying why it needs one rather than a task (R7-6)', async () => {
    showing(pattern({ type: 'station' }));

    expect(
      screen.getByText(
        /This issue comes from the station configuration\. Run a station search to fix it\./,
      ),
    ).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole('button', { name: 'Search the station' }),
    );

    expect(decide.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ decision: 'file' }),
    );
  });

  it('names a station search the same way when the pattern is still watched', async () => {
    showing(
      pattern({
        type: 'station',
        state: 'watching',
        seen: 2,
        tasks: 2,
        recentSeen: 2,
        recentTasks: 2,
        surfacedAt: null,
      }),
    );

    await userEvent.click(
      screen.getByRole('button', { name: 'Search the station' }),
    );

    expect(decide.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ decision: 'file' }),
    );
  });

  it('dismisses a pattern', async () => {
    showing(pattern({}));

    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));

    expect(decide.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ decision: 'dismiss' }),
    );
  });

  it('says how often people corrected it since the fix', () => {
    showing(
      pattern({
        state: 'fixing',
        fix: { before: 0.31, after: 0.12 },
      }),
    );

    expect(
      screen.getByText('0.12 per run. 0.31 per run before.'),
    ).toBeInTheDocument();
  });

  it('offers filing as the one primary action and Dismiss beside it, and nothing else', () => {
    showing(pattern({}));

    expect(screen.getByRole('button', { name: 'File a task' })).toHaveAttribute(
      'data-variant',
      'default',
    );
    expect(screen.getByRole('button', { name: 'Dismiss' })).toHaveAttribute(
      'data-variant',
      'outline',
    );
    expect(screen.queryByRole('link', { name: 'Open the pattern' })).toBeNull();
  });

  const SEARCH_END = {
    at: '2026-11-30T01:24:54.668Z',
    reason:
      'Spotlight did not replay the candidate: the search reached its ceiling first.',
    waitsFor: 'team' as const,
    handOver: null,
  };

  it('says why the last search ended and what to do instead', () => {
    showing(pattern({ type: 'station', searchEnd: SEARCH_END }));

    expect(
      screen.getByText(
        'The last station search ended without a configuration change. Spotlight did not replay the candidate: the search reached its ceiling first. If needed, update the station configuration manually, then dismiss the pattern.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Search the station again' }),
    ).toHaveAttribute('data-variant', 'outline');
  });

  it('hands the best candidate a search left to the team over with why, its diff, and its config pull request to open (R11-P3-25)', async () => {
    const user = userEvent.setup();

    showing(
      pattern({
        type: 'station',
        searchEnd: {
          ...SEARCH_END,
          reason:
            'The best candidate may hide the failure instead of fixing it, so Spotlight leaves it to a person.',
          handOver: {
            searchId: 'search_1',
            candidate: 'no-checks-tool',
            evidence:
              'Its best candidate, no-checks-tool, passed every other check but may hide the failure.',
            changes: [
              {
                part: 'tool',
                name: 'checks',
                kind: 'removed',
                was: null,
                now: null,
              },
            ],
          },
        },
      }),
    );

    expect(
      screen.getByText(
        'Its best candidate, no-checks-tool, passed every other check but may hide the failure.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/checks/, { selector: 'span' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/update the station configuration manually/),
    ).toBeNull();

    await user.click(
      screen.getByRole('button', { name: 'Open config pull request' }),
    );

    expect(openLeft.mutate).toHaveBeenCalledWith({
      teamId: 'team_1',
      searchId: 'search_1',
    });
  });

  it('names the step a calibration that stopped the search asks for, not a change by hand (R10-23)', () => {
    showing(
      pattern({
        type: 'station',
        searchEnd: {
          ...SEARCH_END,
          reason:
            'Calibration read 3 sent-back tasks, 5 needed. Send back 2 more first runs the station gets wrong.',
          waitsFor: 'retry',
        },
      }),
    );

    expect(
      screen.getByText(
        'The last station search ended without a configuration change. Calibration read 3 sent-back tasks, 5 needed. Send back 2 more first runs the station gets wrong.',
      ),
    ).toBeInTheDocument();
  });

  it('says that the station was not seen taking the change of its search, and asks to apply it', () => {
    const reason =
      'Not exercised: Spotlight had not seen the station take the change 28 days after it merged, so it could not tell whether it helped.';

    showing(
      pattern({
        type: 'station',
        searchEnd: { ...SEARCH_END, reason, waitsFor: 'apply' },
      }),
    );

    expect(
      screen.getByText(
        `${reason} Apply the line’s Terraform configuration and dismiss the pattern, or run another station search.`,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Search the station again' }),
    ).toHaveAttribute('data-variant', 'outline');
  });

  it('says that the station took the change of its search since, and no longer asks to apply it', () => {
    const reason =
      'Not exercised: Spotlight had not seen the station take the change 28 days after it merged, so it could not tell whether it helped.';

    showing(
      pattern({
        type: 'station',
        searchEnd: { ...SEARCH_END, reason, waitsFor: 'applied' },
      }),
    );

    expect(
      screen.getByText(
        `${reason} The station now uses this change. If it resolved the issue, dismiss the pattern. Otherwise, run another station search.`,
      ),
    ).toBeInTheDocument();
  });

  it('says that a merged fix did not change the station, and offers filing again only as a secondary action', () => {
    showing(
      pattern({
        configFix: {
          mergedAt: '2026-11-28T10:00:00.000Z',
          files: null,
          unappliedAt: '2026-12-01T10:00:00.000Z',
          unappliedParts: null,
        },
      }),
    );

    expect(
      screen.getByText(
        /^The fix merged on Nov 28, but this station still uses the config from before it\. Apply the line’s Terraform configuration to activate the changes/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'File a task' })).toHaveAttribute(
      'data-variant',
      'outline',
    );
  });

  const FIX_REVERT = {
    at: '2026-12-02T03:34:50.000Z',
    pullRequest: 'https://github.com/acme/api/pull/162',
    number: 162,
    reason: 'Raising the timeout hides slow tests instead of fixing them.',
    fix: 'https://github.com/acme/api/pull/155',
    fixNumber: 155,
  };

  it('says that the fix was reverted, why, and links the revert', () => {
    showing(pattern({ fixRevert: FIX_REVERT }));

    expect(screen.getByText(/The fix in/, { selector: 'p' })).toHaveTextContent(
      'The fix in #155 was reverted in #162. Reason for revert: Raising the timeout hides slow tests instead of fixing them. File a task to try a different fix, or dismiss the pattern.',
    );
    expect(
      screen.getByRole('link', { name: 'Pull request 155 in acme/api' }),
    ).toHaveAttribute('href', FIX_REVERT.fix);
    expect(
      screen.getByRole('link', { name: 'Pull request 162 in acme/api' }),
    ).toHaveAttribute('href', FIX_REVERT.pullRequest);
    expect(
      screen.getByRole('button', { name: 'File a new task' }),
    ).toHaveAttribute('data-variant', 'outline');
  });

  it('says when the revert of the fix does not say why', () => {
    showing(
      pattern({
        fixRevert: { ...FIX_REVERT, reason: null, fix: null, fixNumber: null },
      }),
    );

    expect(
      screen.getByText(/The fix was reverted in/, { selector: 'p' }),
    ).toHaveTextContent(
      'The fix was reverted in #162. The revert has no explanation. File a task to try a different fix, or dismiss the pattern.',
    );
  });

  it.each([
    [
      'https://github.com/acme/api/pull/155',
      'The fix in #155 was reverted in #162. The same task landed a fix again in #170.',
    ],
    [
      null,
      'An earlier fix was reverted in #162. The same task landed a fix again in #170.',
    ],
  ])(
    'tells of the revert and of the fix that landed again while it is checked (reverted: %s)',
    (reverted, says) => {
      showing(pattern({ state: 'fixing' }), 'not-waiting', {
        pullRequest: 'https://github.com/acme/api/pull/170',
        number: 170,
        revertedBy: 'https://github.com/acme/api/pull/162',
        reason: null,
        reverted,
      });

      expect(
        screen.getByText(/landed a fix again/, { selector: 'p' }),
      ).toHaveTextContent(says);
      expect(
        screen.getByRole('link', { name: 'Pull request 170 in acme/api' }),
      ).toHaveAttribute('href', 'https://github.com/acme/api/pull/170');
    },
  );

  it('shows a pattern from a server that does not tell of a fix that landed again', () => {
    showing(pattern({ state: 'fixing' }), 'not-waiting');
    cleanup();
    Reflect.deleteProperty(found.data ?? {}, 'fixLandedAgain');
    render(
      <MemoryRouter>
        <PatternReview slug="acme" teamId="team_1" patternId="pattern_1" />
      </MemoryRouter>,
    );

    expect(screen.getByText('Corrections')).toBeInTheDocument();
    expect(screen.queryByText(/landed a fix again/)).toBeNull();
  });

  it('shows the state of a pattern that no longer waits for the team', () => {
    showing(pattern({ state: 'dismissed' }));

    const state = screen
      .getAllByRole('term')
      .find((term) => term.textContent === 'State');

    expect(state?.nextElementSibling).toHaveTextContent('Dismissed');
  });

  const withFallback = () =>
    render(
      <MemoryRouter>
        <PatternReview
          slug="acme"
          teamId="team_1"
          patternId="pattern_1"
          fallback={<p>What the notice said</p>}
        />
      </MemoryRouter>,
    );

  it('shows the fallback it is given in place of a pattern that is gone', () => {
    found.data = undefined;
    withFallback();

    expect(screen.getByText('What the notice said')).toBeInTheDocument();
    expect(screen.queryByText('This pattern is gone')).toBeNull();
  });

  it('shows the fallback it is given below the error when the pattern could not load', () => {
    found.data = undefined;
    found.errorUpdateCount = 1;
    found.error = new Error('Network down');
    withFallback();

    expect(screen.getByText('What the notice said')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /try again/i }),
    ).toBeInTheDocument();
  });

  it('links a filed pattern to its maintenance task and offers no choice', () => {
    showing(
      pattern({
        state: 'filed',
        route: {
          kind: 'task',
          taskId: 'task_fix',
          proposalId: null,
          revisionId: null,
          retirementId: null,
          pullRequest: null,
        },
      }),
    );

    expect(screen.getByRole('link', { name: 'Filed' })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/tasks/task_fix',
    );
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
  });

  it('says a pattern about a memory waits for the pull request that forgets it, and links it', () => {
    showing(
      usage({
        type: 'memory',
        detector: 'ineffective-memory',
        key: 'usage:ineffective-memory:station_build:delivery/uploads',
        summary: 'delivery/uploads does not help runs at Implementation',
        state: 'fixing',
        fixingSince: '2026-11-28T10:00:00.000Z',
        route: {
          kind: 'memory-change',
          taskId: null,
          proposalId: null,
          revisionId: 'revision_41',
          retirementId: 'retirement_41',
          pullRequest: {
            url: 'https://github.com/acme/handbook/pull/41',
            state: 'open',
          },
        },
        settling: null,
      }),
    );

    expect(
      screen.getByText(
        'Filed. Waiting for the team to merge the memory pull request',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', {
        name: 'Pull request 41 in acme/handbook, open',
      }),
    ).toHaveAttribute('href', 'https://github.com/acme/handbook/pull/41');
  });
});
