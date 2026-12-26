import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ComponentProps } from 'react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

import { StationSearchability } from '@/components/features/stations/activity/StationSearchability';
import type {
  JudgeDraftResponseDto,
  NotSearchableResponseDto,
} from '@/lib/api';

const propose = vi.fn();
const proposeDraft = vi.fn();

vi.mock('@/hooks/api/useCalibration', () => ({
  useCalibrationPlan: () => ({ data: undefined, isPending: true }),
  useStartCalibration: () => ({ mutate: vi.fn(), isPending: false }),
  useProposeCeilingRaise: () => ({
    mutate: propose,
    isPending: false,
    isSuccess: false,
    isError: false,
  }),
  useProposeJudgeDraft: () => ({
    mutate: proposeDraft,
    isPending: false,
    isSuccess: false,
    isError: false,
  }),
}));

const UNCALIBRATED: NotSearchableResponseDto = {
  kind: 'replay-uncalibrated',
  reason: 'Too few tasks were replayed twice to calibrate.',
  todo: 'Tasks replayed twice: 3 of 10 needed. Please start a calibration of the station.',
  blocking: true,
  severity: 'warning',
  retryCeiling: null,
  draft: null,
  pendingJudgings: 0,
};

const SEARCHES_OFF: NotSearchableResponseDto = {
  kind: 'searches-off',
  reason: 'Searches are off for this station.',
  todo: 'To let Spotlight search for a better config, please turn search on for the line or the station.',
  blocking: true,
  severity: 'info',
  retryCeiling: null,
  draft: null,
  pendingJudgings: 0,
};

const NO_RUNS: NotSearchableResponseDto = {
  kind: 'no-runs-to-replay',
  reason: 'The station has no accepted runs to replay.',
  todo: 'Searches replay only the tasks that people accepted. Please accept work done at this station.',
  blocking: true,
  severity: 'info',
  retryCeiling: null,
  draft: null,
  pendingJudgings: 0,
};

const NO_REPLAY_CHECK: NotSearchableResponseDto = {
  kind: 'no-replay-check',
  reason: 'The line has no replay_check block.',
  todo: 'A calibration replays the station under the ceiling of this block. Please add a replay_check block to the line.',
  blocking: true,
  severity: 'warning',
  retryCeiling: null,
  draft: null,
  pendingJudgings: 0,
};

const NO_JUDGE: NotSearchableResponseDto = {
  kind: 'no-judge',
  reason: 'The station has no judge.',
  todo: 'Searches compare replays only with the change people accepted. Please add a judge block with claims that a good run at this station makes true.',
  blocking: false,
  severity: 'info',
  retryCeiling: null,
  draft: null,
  pendingJudgings: 0,
};

const AWAITING_LIVE_RUNS: NotSearchableResponseDto = {
  kind: 'awaiting-live-runs',
  reason: 'The live config is new and has too few live runs yet.',
  todo: 'The next search calibrates the station once 3 live runs end (1 so far).',
  blocking: true,
  severity: 'info',
  retryCeiling: null,
  draft: null,
  pendingJudgings: 0,
};

type Query = ComponentProps<typeof StationSearchability>['searchability'];

const loaded = (reasons: NotSearchableResponseDto[]): Query => ({
  data: {
    stationId: 'station_1',
    searchable: !reasons.some((each) => each.blocking),
    calibration: 'tracks-live',
    reasons,
    caveat: null,
    sentBackLack: null,
    raise: null,
    judgeWait: null,
    paused: null,
    judge: {
      judgedBy: 'Judged by claude-opus-5-5 (high) on profile careful.',
      heldBecause: null,
    },
  },
  isPending: false,
  errorUpdateCount: 0,
  error: null,
  isFetching: false,
  refetch: vi.fn(),
});

const failing = (error: unknown): Query => ({
  data: undefined,
  isPending: false,
  errorUpdateCount: 1,
  error,
  isFetching: false,
  refetch: vi.fn(),
});

const show = (searchability: Query) =>
  render(
    <MemoryRouter>
      <StationSearchability
        searchability={searchability}
        slug="acme"
        teamId="team_1"
        targetStation={{
          lineId: 'line_1',
          lineKey: 'delivery',
          lineName: 'Delivery',
          stationId: 'station_1',
          stationKey: 'build',
          stationName: 'Build',
        }}
        mayCalibrate
      />
    </MemoryRouter>,
  );

const reasons = () =>
  within(
    screen.getByRole('list', { name: 'What keeps config search back' }),
  ).getAllByRole('listitem');

const warned = (item: HTMLElement) =>
  item.querySelector('[data-warning]')?.getAttribute('data-warning');

describe('StationSearchability', () => {
  it('says judging is held until the team sets its judge', () => {
    const query = loaded([]);
    show({
      ...query,
      data: query.data && {
        ...query.data,
        judge: {
          judgedBy: null,
          heldBecause: "Set the team's judge in Terraform.",
        },
      },
    });

    expect(reasons()).toHaveLength(1);
    expect(reasons()[0]).toHaveTextContent(
      "Set the team's judge in Terraform.",
    );
  });

  it('says nothing about a judge that can judge', () => {
    show(loaded([]));

    expect(
      screen.queryByRole('list', { name: 'What keeps config search back' }),
    ).toBeNull();
  });

  it('offers one action while searches skip for a written ceiling too low: Propose the priced amount (R11 F1)', async () => {
    const query = loaded([]);
    show({
      ...query,
      data: query.data && {
        ...query.data,
        raise: {
          ceiling: 'search',
          to: { amount: 21, currency: 'USD' },
          proposed: null,
          failed: null,
        },
      },
    });

    const [only] = reasons();
    expect(only).toHaveTextContent('Searches need a search ceiling of $21.');

    await userEvent.click(screen.getByRole('button', { name: 'Propose $21' }));

    expect(propose).toHaveBeenCalledWith({
      teamId: 'team_1',
      stationId: 'station_1',
      ceiling: 'search',
    });
  });

  it('links the pull request already raising the ceiling instead of offering another (R11 F1)', () => {
    const query = loaded([]);
    show({
      ...query,
      data: query.data && {
        ...query.data,
        raise: {
          ceiling: 'search',
          to: { amount: 21, currency: 'USD' },
          proposed: { url: 'https://github.com/acme/infra/pull/600' },
          failed: null,
        },
      },
    });

    expect(screen.queryByRole('button', { name: 'Propose $21' })).toBeNull();
    expect(
      screen.getByRole('link', { name: 'Its pull request is open.' }),
    ).toHaveAttribute('href', 'https://github.com/acme/infra/pull/600');
  });

  it('says why the last pull request raising the ceiling was not opened, and offers to propose again', () => {
    const query = loaded([]);
    show({
      ...query,
      data: query.data && {
        ...query.data,
        raise: {
          ceiling: 'search',
          to: { amount: 21, currency: 'USD' },
          proposed: null,
          failed:
            'Spotlight could not open the pull request: workspace is not connected to GitHub.',
        },
      },
    });

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Spotlight could not open the pull request: workspace is not connected to GitHub.',
    );
    expect(
      screen.getByRole('button', { name: 'Propose $21' }),
    ).toBeInTheDocument();
  });

  it('says which monthly ceiling a judge proposal waits on (R11-P3-57)', () => {
    const query = loaded([]);
    show({
      ...query,
      data: query.data && {
        ...query.data,
        judgeWait: {
          kind: 'proposal',
          needed: { amount: 181.2, currency: 'USD' },
          note: "A judge proposal waits on the line's monthly search ceiling; raise monthly_ceiling to at least 181.20 USD to prove it.",
        },
      },
    });

    const [only] = reasons();
    expect(only).toHaveTextContent(
      'raise monthly_ceiling to at least 181.20 USD to prove it.',
    );
  });

  it('says what a calibration paused at a written ceiling needs, in one sentence, and offers to propose the raise', async () => {
    const query = loaded([]);
    show({
      ...query,
      data: query.data && {
        ...query.data,
        paused: {
          replayId: 'replay_1',
          kind: 'ceiling',
          needed: { amount: 19, currency: 'USD' },
          note: 'Paused: raise its ceiling to $19.00.',
          todo: 'It resumes once the replay_check ceiling is raised.',
          raise: {
            ceiling: 'replay_check',
            to: { amount: 19, currency: 'USD' },
            proposed: null,
            failed: null,
          },
        },
      },
    });

    const [only] = reasons();
    expect(only).toHaveTextContent('Paused: raise its ceiling to $19.00.');
    expect(only).toHaveTextContent(
      'It resumes once the replay_check ceiling is raised.',
    );

    await userEvent.click(screen.getByRole('button', { name: 'Propose $19' }));

    expect(propose).toHaveBeenCalledWith({
      teamId: 'team_1',
      stationId: 'station_1',
      ceiling: 'replay_check',
    });
  });

  it('says which monthly_ceiling a calibration paused on the line’s month needs, and offers to propose it (R11-P2-86)', async () => {
    const query = loaded([]);
    const note =
      'Paused: raise the line’s monthly_ceiling to $56.00, or wait until the month renews on 2027-01-01.';
    show({
      ...query,
      data: query.data && {
        ...query.data,
        paused: {
          replayId: 'replay_1',
          kind: 'month',
          needed: { amount: 55.62, currency: 'USD' },
          note,
          todo: 'It resumes once the line’s search month has room.',
          raise: {
            ceiling: 'search_month',
            to: { amount: 56, currency: 'USD' },
            proposed: null,
            failed: null,
          },
        },
      },
    });

    const [only] = reasons();
    expect(only).toHaveTextContent(note);

    await userEvent.click(screen.getByRole('button', { name: 'Propose $56' }));

    expect(propose).toHaveBeenCalledWith({
      teamId: 'team_1',
      stationId: 'station_1',
      ceiling: 'search_month',
    });
  });

  it('shows nothing for a searchable station', () => {
    const { container } = show(loaded([]));

    expect(container.textContent).toBe('');
  });

  it('shows the reason as a title and what to do under it, with no prefix', () => {
    show(loaded([NO_REPLAY_CHECK]));

    const [only] = reasons();
    expect(reasons()).toHaveLength(1);
    expect(within(only).getByText(NO_REPLAY_CHECK.reason)).toBeTruthy();
    expect(within(only).getByText(NO_REPLAY_CHECK.todo)).toBeTruthy();
    expect(warned(only)).toBe('true');
    expect(only.textContent).not.toContain('Not searchable');
  });

  it('tells a screen reader whether the reason keeps search from running', () => {
    show(loaded([NO_REPLAY_CHECK, NO_JUDGE]));

    const [blocking, hint] = reasons();
    expect(blocking.textContent).toMatch(/^Config search can’t run\. /);
    expect(hint.textContent).toMatch(/^Config search note\. /);
  });

  it('offers the agent where an agent can make the fix, and not where only people can', () => {
    show(loaded([NO_REPLAY_CHECK, NO_RUNS]));

    const [replayCheck, runs] = reasons();
    expect(
      within(replayCheck).getByRole('link', { name: 'Ask the agent' }),
    ).toBeTruthy();
    expect(within(runs).queryByRole('link')).toBeNull();
  });

  it('offers a calibration only where the fix is to start one (R10-7)', () => {
    show(loaded([UNCALIBRATED, NO_REPLAY_CHECK]));

    const [uncalibrated, replayCheck] = reasons();
    expect(
      within(uncalibrated).getByRole('button', { name: 'Calibrate' }),
    ).toBeTruthy();
    expect(within(replayCheck).queryByRole('button')).toBeNull();
  });

  it('offers to retry a calibration that stopped at its ceiling for what one sized to the station costs (R11-P3-15)', () => {
    show(
      loaded([
        {
          ...UNCALIBRATED,
          reason: 'The calibration stopped at its 9.26 USD ceiling.',
          todo: 'Tasks replayed twice: 7 of 10 needed. Please calibrate again for about 22.00 USD.',
          retryCeiling: { amount: 22, currency: 'USD' },
        },
      ]),
    );

    expect(
      within(reasons()[0]).getByRole('button', { name: 'Retry for $22.00' }),
    ).toBeVisible();
  });

  it('lists several reasons, blocking ones first', () => {
    show(loaded([NO_JUDGE, NO_REPLAY_CHECK, NO_RUNS]));

    const [first, second, third] = reasons();
    expect(first.textContent).toContain(NO_REPLAY_CHECK.reason);
    expect(second.textContent).toContain(NO_RUNS.reason);
    expect(third.textContent).toContain(NO_JUDGE.reason);
    expect(reasons().map(warned)).toEqual(['true', 'false', 'false']);
  });

  it('reads a reason the server calls info as a note, even where it keeps search from running', () => {
    show(loaded([NO_RUNS]));

    const [only] = reasons();
    expect(warned(only)).toBe('false');
    expect(only.textContent).toMatch(/^Config search can’t run\. /);
  });

  it('says a new live config waits for its live runs, as a note with nothing to ask or start (R10-34)', () => {
    show(loaded([AWAITING_LIVE_RUNS]));

    const [only] = reasons();
    expect(warned(only)).toBe('false');
    expect(only.textContent).toContain(AWAITING_LIVE_RUNS.todo);
    expect(within(only).queryByRole('link')).toBeNull();
    expect(within(only).queryByRole('button')).toBeNull();
  });

  it('reads a non-blocking reason as a quieter hint', () => {
    show(loaded([NO_JUDGE]));

    expect(warned(reasons()[0])).toBe('false');
  });

  it('shows that searches are off as a note, with no agent to ask, when a person turned them off', () => {
    show(loaded([SEARCHES_OFF]));

    const [only] = reasons();
    expect(reasons()).toHaveLength(1);
    expect(only.textContent).toContain(SEARCHES_OFF.reason);
    expect(warned(only)).toBe('false');
    expect(within(only).queryByRole('link')).toBeNull();
  });

  it('offers to try again when it could not load', async () => {
    const query = failing({ status: 500 });

    show(query);

    expect(
      screen.getByText(
        'The station’s config search status could not be loaded.',
      ),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(query.refetch).toHaveBeenCalled();
  });

  it('shows nothing when the station has no live config to search yet', () => {
    const { container } = show(failing({ status: 404 }));

    expect(container.textContent).toBe('');
  });

  describe('a reading off live with a drafted judge claim (R11-P2-93, R11-P2-97)', () => {
    const DRAFT: JudgeDraftResponseDto = {
      sentBack: {
        runs: ['run_1', 'run_2', 'run_3', 'run_4', 'run_5'].map(
          (runId, at) => ({
            runId,
            title: at === 0 ? 'Add GET /widgets' : null,
          }),
        ),
        pattern: {
          id: 'pat_spec',
          key: 'api-spec-not-updated',
          summary: 'The agent skipped updating openapi.yaml.',
        },
        claim: 'The change updates openapi.yaml.',
      },
      accepted: null,
      proposable: true,
      proposed: null,
    };

    const OFF_LIVE: NotSearchableResponseDto = {
      kind: 'replay-off-live',
      reason: 'Replays of the live config don’t track live runs.',
      todo: 'The judge passes 15 of 27 runs people sent back. People sent 9 of the 15 runs it passed back for api-spec-not-updated. Propose the must-hold claim “The change updates openapi.yaml.” to fail them.',
      blocking: true,
      severity: 'warning',
      retryCeiling: null,
      draft: DRAFT,
      pendingJudgings: 0,
    };

    it('links the sent-back runs the judge passed and their pattern, with a count of the rest', () => {
      show(loaded([OFF_LIVE]));

      const [only] = reasons();
      expect(
        within(only)
          .getByRole('link', { name: 'Add GET /widgets' })
          .getAttribute('href'),
      ).toBe('/w/acme/team/team_1/runs/run_1');
      expect(within(only).getByRole('link', { name: 'run_3' })).toBeTruthy();
      expect(within(only).queryByRole('link', { name: 'run_4' })).toBeNull();
      expect(only.textContent).toContain('and 2 more');
      expect(
        within(only)
          .getByRole('link', {
            name: 'The agent skipped updating openapi.yaml.',
          })
          .getAttribute('href'),
      ).toContain('patterns');
    });

    it('offers to propose the drafted claim before a calibration', async () => {
      show(loaded([OFF_LIVE]));

      const [only] = reasons();
      const buttons = within(only).getAllByRole('button');
      expect(buttons[0]?.textContent).toBe('Propose');
      expect(only.textContent).toContain('Not replayed.');
      await userEvent.click(buttons[0]);
      expect(proposeDraft).toHaveBeenCalledWith({
        teamId: 'team_1',
        stationId: 'station_1',
      });
    });

    it('links the pull request a person already opened instead of offering it again', () => {
      show(
        loaded([
          {
            ...OFF_LIVE,
            draft: {
              sentBack: null,
              accepted: {
                runs: [{ runId: 'run_9', title: 'Fix a typo' }],
                claim: 'The note names a signal.',
                rewrite: 'The note names a signal, where the task asks for it.',
              },
              proposable: false,
              proposed: {
                url: 'https://github.com/acme/platform/pull/7',
                state: 'opened',
                reason: null,
              },
            },
          },
        ]),
      );

      const [only] = reasons();
      expect(
        within(only).queryByRole('button', { name: 'Propose' }),
      ).toBeNull();
      expect(
        within(only)
          .getByRole('link', { name: 'Its pull request is open.' })
          .getAttribute('href'),
      ).toBe('https://github.com/acme/platform/pull/7');
      expect(only.textContent).toContain('Accepted, judge failed: Fix a typo');
    });

    it('says the pull request was closed, and offers no second one', () => {
      show(
        loaded([
          {
            ...OFF_LIVE,
            draft: {
              ...DRAFT,
              proposable: false,
              proposed: { url: null, state: 'closed', reason: null },
            },
          },
        ]),
      );

      const [only] = reasons();
      expect(
        within(only).queryByRole('button', { name: 'Propose' }),
      ).toBeNull();
      expect(only.textContent).toContain('Its pull request was closed.');
    });

    it('says the pull request was merged, and why one is blocked', () => {
      show(
        loaded([
          {
            ...OFF_LIVE,
            draft: {
              ...DRAFT,
              proposable: false,
              proposed: {
                url: 'https://github.com/acme/platform/pull/7',
                state: 'merged',
                reason: null,
              },
            },
          },
          {
            ...OFF_LIVE,
            reason: 'Replays of another config don’t track live runs.',
            draft: {
              ...DRAFT,
              proposable: false,
              proposed: {
                url: null,
                state: 'blocked',
                reason:
                  'Spotlight cannot open the pull request yet: the file is gone.',
              },
            },
          },
        ]),
      );

      const [merged, blocked] = reasons();
      expect(
        within(merged).getByRole('link', {
          name: 'Its pull request was merged.',
        }),
      ).toBeTruthy();
      expect(within(blocked).getByRole('alert').textContent).toBe(
        'Spotlight cannot open the pull request yet: the file is gone.',
      );
      expect(
        within(blocked).queryByRole('button', { name: 'Propose' }),
      ).toBeNull();
    });

    it('offers a draft whose pull request failed again, and says it failed', () => {
      show(
        loaded([
          {
            ...OFF_LIVE,
            draft: {
              ...DRAFT,
              proposable: true,
              proposed: {
                url: null,
                state: 'failed',
                reason: 'Spotlight could not open the pull request.',
              },
            },
          },
        ]),
      );

      const [only] = reasons();
      expect(
        within(only).getByRole('button', { name: 'Propose' }),
      ).toBeTruthy();
      expect(within(only).getByRole('alert').textContent).toBe(
        'Spotlight could not open the pull request.',
      );
    });
  });
});
