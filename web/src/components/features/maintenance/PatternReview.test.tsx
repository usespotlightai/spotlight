import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PatternReview } from '@/components/features/maintenance/PatternReview';
import type {
  PatternFromCorrectionsResponseDto,
  PatternFromUsageResponseDto,
  UsageWaitingFor,
} from '@/lib/api';
import type { Correction, Pattern, PatternDetail } from '@/lib/maintenance';

const found = {
  data: undefined as PatternDetail | undefined,
  isPending: false,
  isFetching: false,
  errorUpdateCount: 0,
  error: null,
  refetch: vi.fn(),
};
const draft = {
  data: {
    title: 'Stop a repeated correction: Agents read optional settings',
    description: 'People corrected the agents on this line 3 times.',
    stationId: 'station_build',
    stations: [
      { id: 'station_spec', name: 'Spec' },
      { id: 'station_build', name: 'Implementation' },
    ],
  },
  isPending: false,
  isFetching: false,
  errorUpdateCount: 0,
  error: null,
  refetch: vi.fn(),
};
const decide = {
  mutate: vi.fn(),
  mutateAsync: vi.fn(async () => undefined),
  isPending: false,
  isError: false,
  error: null,
  variables: undefined,
};

vi.mock('@/hooks/api/useMaintenance', () => ({
  usePattern: () => found,
  usePatternTaskDraft: () => draft,
  useDecidePattern: () => decide,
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
  dismissedUntil: null,
  route: null,
  filesTo: FILES_TO[over.type ?? 'codebase'],
  threshold: { seen: 3, tasks: 2, withinDays: 14 },
  historyCheck: null,
  fix: null,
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
  dismissedUntil: null,
  route: null,
  filesTo: 'search',
  settling: null,
  finding: {
    proposal: null,
    facts: [
      {
        label: 'Cost per accepted run',
        value: '$0.84 over the last 10 runs',
      },
      { label: 'Baseline', value: '$0.32 over the 30 runs before' },
    ],
    examples: [
      {
        runId: 'run_costly',
        beganAt: '2026-11-27T09:00:00.000Z',
        note: '$3.10, accepted',
      },
    ],
  },
  ...over,
});

const correction: Correction = {
  id: 'correction_1',
  taskId: 'task_1',
  source: 'review-comment',
  text: 'The timeout can be null here.',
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
) => {
  found.data =
    shown.source === 'corrections'
      ? {
          source: 'corrections',
          pattern: shown,
          corrections: [correction],
          filingBlock,
        }
      : { source: 'usage', pattern: shown, filingBlock };
  return render(
    <MemoryRouter>
      <PatternReview slug="acme" teamId="team_1" patternId="pattern_1" />
    </MemoryRouter>,
  );
};

beforeEach(() => {
  decide.mutate.mockReset();
  decide.mutateAsync.mockClear();
});

describe('PatternReview', () => {
  it('shows the corrections behind a pattern', () => {
    showing(pattern({}));

    expect(screen.getByText('3 corrections on 2 tasks')).toBeInTheDocument();
    expect(screen.getAllByText('Corrections')).toHaveLength(2);
    expect(
      screen.getByText('The timeout can be null here.'),
    ).toBeInTheDocument();
    expect(screen.getByText('src/settings.ts:41-44')).toBeInTheDocument();
    expect(screen.getByText('Caught by the new check')).toBeInTheDocument();
  });

  it('shows what the runs of a usage pattern show, and its costliest runs', () => {
    showing(usage());

    expect(screen.getByText('10 runs on 4 tasks')).toBeInTheDocument();
    expect(screen.getByText('Cost outlier in the runs')).toBeInTheDocument();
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

  it('sends a usage pattern to a search of its station', async () => {
    showing(usage());

    await userEvent.click(
      screen.getByRole('button', { name: 'Search the station' }),
    );

    expect(decide.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ decision: 'file' }),
    );
  });

  it('says what a fixed usage pattern waits for before it settles', () => {
    const fixing = {
      state: 'fixing',
      fixingSince: '2026-11-28T10:00:00.000Z',
      route: { kind: 'search', taskId: null, memoryId: null, upkeepId: null },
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

  it('shows a hand-off bounce with the change it proposes, and lets the team take it', async () => {
    showing(
      usage({
        key: 'usage:hand-off-bounce:station_build:station_review',
        summary:
          'Review sent work from Implementation back on 3 tasks in the last 14 days',
        type: 'process',
        detector: 'hand-off-bounce',
        filesTo: 'team',
        seen: 4,
        tasks: 3,
        finding: {
          proposal:
            'Agree on what work from Implementation must have before Review takes it',
          facts: [{ label: 'Sent back by', value: 'Review' }],
          examples: [
            {
              runId: 'run_review',
              beganAt: '2026-11-27T10:00:00.000Z',
              note: '“The migration is missing.”',
            },
          ],
        },
      }),
    );

    expect(screen.getByText('Hand-off bounce in the runs')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Agree on what work from Implementation must have before Review takes it',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^Run on / })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/runs/run_review',
    );
    expect(screen.getByText('“The migration is missing.”')).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole('button', { name: 'Take it as a team' }),
    );

    expect(decide.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ decision: 'file' }),
    );
  });

  it('says the team took a hand-off bounce and when it settles', () => {
    const taken = (runs: number, tasks: number) =>
      showing(
        usage({
          type: 'process',
          detector: 'hand-off-bounce',
          filesTo: 'team',
          state: 'fixing',
          fixingSince: '2026-11-28T10:00:00.000Z',
          route: { kind: 'team', taskId: null, memoryId: null, upkeepId: null },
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
      screen.getByText('The team took it, settles on Dec 12'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /team took it/ })).toBeNull();
    view.unmount();

    taken(1, 1);
    expect(
      screen.getByText(
        'The team took it, settles on Dec 12, seen again in 1 run on 1 task since',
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
            memoryId: null,
            upkeepId: null,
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
      screen.getByText('Watching: 2 of 3 corrections, 2 of 2 tasks in 14 days'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Dismiss' }),
    ).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'File a task' }));

    expect(
      await screen.findByRole('dialog', { name: 'File a task' }),
    ).toBeInTheDocument();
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

  it('says why a pattern cannot be filed while every maintenance slot is taken', () => {
    showing(pattern({}), 'slots-full');

    const file = screen.getByRole('button', { name: 'File a task' });

    expect(file).toBeDisabled();
    expect(file).toHaveAccessibleDescription(
      'Each maintenance slot on this line is taken. Filing opens when a maintenance task finishes.',
    );
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeEnabled();
  });

  it('sends a station pattern to a station search', async () => {
    showing(pattern({ type: 'station' }));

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
        fix: { before: 0.31, after: 0.12, verdict: 'better' },
      }),
    );

    expect(
      screen.getByText('Fewer corrections: 0.12 per run, 0.31 before'),
    ).toBeInTheDocument();
  });

  it('keeps the link it is given beside the decision', () => {
    found.data = {
      source: 'corrections',
      pattern: pattern({}),
      corrections: [correction],
      filingBlock: null,
    };
    render(
      <MemoryRouter>
        <PatternReview slug="acme" teamId="team_1" patternId="pattern_1">
          <a href="/pattern">Open the pattern</a>
        </PatternReview>
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('link', { name: 'Open the pattern' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'File a task' })).toBeVisible();
  });

  it('links a filed pattern to its maintenance task and offers no choice', () => {
    showing(
      pattern({
        state: 'filed',
        route: {
          kind: 'task',
          taskId: 'task_fix',
          memoryId: null,
          upkeepId: null,
        },
      }),
    );

    expect(screen.getByRole('link', { name: 'Filed' })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/tasks/task_fix',
    );
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
  });

  it('links a pattern about a memory to the memory review that holds its change', () => {
    showing(
      usage({
        type: 'memory',
        detector: 'ineffective-memory',
        key: 'usage:ineffective-memory:station_build:memory_41',
        summary: 'M-41 does not help runs at Implementation',
        state: 'fixing',
        fixingSince: '2026-11-28T10:00:00.000Z',
        route: {
          kind: 'memory-change',
          taskId: null,
          memoryId: 'memory_41',
          upkeepId: 'upkeep_1',
        },
        settling: null,
      }),
    );

    expect(
      screen.getByRole('link', {
        name: 'Filed, waiting for the team to review the memory change',
      }),
    ).toHaveAttribute('href', '/w/acme/team/team_1/memory/upkeep/upkeep_1');
  });
});
