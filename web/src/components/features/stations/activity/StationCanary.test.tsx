import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { StationCanary } from '@/components/features/stations/activity/StationCanary';
import type { CanaryResponseDto } from '@/lib/api';
import { partial } from '@/test/partial';

type CanaryQuery = {
  data: CanaryResponseDto[] | undefined;
  isPending: boolean;
  errorUpdateCount: number;
  error: unknown;
  isFetching: boolean;
  refetch: () => void;
};

const loaded = (data: CanaryResponseDto[]): CanaryQuery => ({
  data,
  isPending: false,
  errorUpdateCount: 0,
  error: null,
  isFetching: false,
  refetch: vi.fn(),
});

const canaries = vi.fn<() => CanaryQuery>();
const stop = vi.fn();
const stopping = vi.fn(() => ({
  mutate: stop,
  isPending: false,
  isError: false,
  error: null as unknown,
}));

vi.mock('@/hooks/api/useCanaries', () => ({
  useCanaries: () => canaries(),
}));

vi.mock('@/hooks/api/useStopCanary', () => ({
  useStopCanary: () => stopping(),
}));

const CANARY = partial<CanaryResponseDto>({
  canaryId: 'canary_1',
  stationId: 'station_1',
  pullRequest: { url: 'https://github.com/acme/config/pull/42', number: 42 },
  state: 'running',
  aim: 'no-worse',
  onPass: 'suggest',
  share: 0.3,
  margin: 0.05,
  startedAt: '2026-12-03T09:00:00.000Z',
  decidableBy: '2026-12-11T09:00:00.000Z',
  endsAt: '2026-12-17T09:00:00.000Z',
  endedAt: null,
  ending: null,
  confidence: null,
  approvedBy: 'review:octocat',
  live: { runs: 70, settled: 60, costed: 60, spent: 60 },
  variant: { runs: 30, settled: 25, costed: 25, spent: 26 },
  extraCost: 1,
  extraCostAtLeast: 0.5,
  ceiling: 10,
  patternFrom: null,
  currency: 'USD',
  guards: [
    {
      guard: 'sent-back-or-held',
      live: { count: 6, of: 60 },
      variant: { count: 2, of: 25 },
      difference: -0.02,
      lower: -0.2,
      upper: 0.16,
      upperAtEnd: 0.12,
    },
  ],
});

const guards = () => within(screen.getByRole('list', { name: 'Guards' }));

describe('StationCanary', () => {
  it('reads the running canary of the station: a verdict, its guards, spend and terms', () => {
    canaries.mockReturnValue(
      loaded([
        {
          ...CANARY,
          canaryId: 'canary_old',
          state: 'stopped',
          startedAt: '2026-11-01T09:00:00.000Z',
        },
        { ...CANARY, stationId: 'elsewhere', canaryId: 'canary_0' },
        CANARY,
      ]),
    );

    render(<StationCanary teamId="team_1" stationId="station_1" />);

    expect(screen.getByText('Running on 30% of tasks')).toBeTruthy();
    expect(
      screen.getByText(
        'No guard currently performs worse than the live configuration. Expected decision by Dec 11.',
      ),
    ).toBeTruthy();
    expect(guards().getByText('Sent back, held or failed')).toBeTruthy();
    expect(guards().getByText('8% of 25')).toBeTruthy();
    expect(guards().getByText('−2 pts')).toBeTruthy();
    expect(guards().getByText('Not clear yet')).toBeTruthy();
    expect(
      screen.getByText(
        'Extra spend on the new config: about $1.00, at least $0.50. The limit is $10.00.',
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        /To pass, every guard must match or beat the live configuration\. If the test passes, Spotlight recommends merging the pull request\. Approved by octocat on GitHub\./,
      ),
    ).toBeTruthy();
  });

  it('links the config pull request it runs, once Spotlight has opened it', () => {
    canaries.mockReturnValue(loaded([CANARY]));

    const { unmount } = render(
      <StationCanary teamId="team_1" stationId="station_1" />,
    );

    expect(
      screen.getByRole('link', { name: 'Pull request #42' }),
    ).toHaveProperty('href', 'https://github.com/acme/config/pull/42');

    unmount();
    canaries.mockReturnValue(loaded([{ ...CANARY, pullRequest: null }]));
    render(<StationCanary teamId="team_1" stationId="station_1" />);

    expect(screen.queryByRole('link', { name: /Pull request/ })).toBeNull();
  });

  it('stops only once a person confirms', async () => {
    canaries.mockReturnValue(loaded([CANARY]));
    const user = userEvent.setup();

    render(<StationCanary teamId="team_1" stationId="station_1" />);

    await user.click(screen.getByRole('button', { name: 'Stop' }));

    expect(stop).not.toHaveBeenCalled();
    expect(screen.getByText('Stop the canary?')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Stop canary' }));

    expect(stop).toHaveBeenCalledWith({
      teamId: 'team_1',
      canaryId: 'canary_1',
    });
  });

  it('says it is stopping while the stop runs', () => {
    canaries.mockReturnValue(loaded([CANARY]));
    stopping.mockReturnValueOnce({
      mutate: stop,
      isPending: true,
      isError: false,
      error: null,
    });

    render(<StationCanary teamId="team_1" stationId="station_1" />);

    expect(screen.getByRole('button', { name: 'Stopping…' })).toHaveProperty(
      'disabled',
      true,
    );
  });

  it('says when and why an ended canary ended, with no stop', () => {
    canaries.mockReturnValue(
      loaded([
        {
          ...CANARY,
          state: 'failed',
          endedAt: '2026-12-12T09:00:00.000Z',
          ending: 'worse',
          confidence: 'high',
        },
      ]),
    );

    render(<StationCanary teamId="team_1" stationId="station_1" />);

    expect(
      screen.getByText('Failed on Dec 12, after 9 days on 30% of tasks'),
    ).toBeTruthy();
    expect(
      screen.getByText(
        'The new configuration performed worse than the live configuration by more than the allowed margin. Confidence is high.',
      ),
    ).toBeTruthy();
    expect(guards().getByText('Not decided')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
  });

  it('says when Spotlight started it, and that the pattern went down', () => {
    canaries.mockReturnValue(
      loaded([
        {
          ...CANARY,
          state: 'passed',
          aim: 'pattern',
          endedAt: '2026-12-10T09:00:00.000Z',
          ending: 'likely-improved',
          confidence: 'medium',
          approvedBy: 'spotlight',
        },
      ]),
    );

    render(<StationCanary teamId="team_1" stationId="station_1" />);

    expect(
      screen.getByText(
        'The pattern occurred less often with the new configuration (medium confidence).',
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        /Spotlight started this canary because replays couldn’t test the change\./,
      ),
    ).toBeTruthy();
  });

  it('says why a stop failed', () => {
    canaries.mockReturnValue(loaded([CANARY]));
    stopping.mockReturnValueOnce({
      mutate: stop,
      isPending: false,
      isError: true,
      error: { message: 'The canary has already ended.' },
    });

    render(<StationCanary teamId="team_1" stationId="station_1" />);

    expect(screen.getByRole('alert').textContent).toBe(
      'Couldn’t stop the canary. The canary has already ended.',
    );
  });

  it('shows a loading state, not an empty one, while canaries load', () => {
    canaries.mockReturnValue({
      ...loaded([]),
      data: undefined,
      isPending: true,
    });

    render(<StationCanary teamId="team_1" stationId="station_1" />);

    expect(
      screen.getByRole('status', { name: 'Loading station canary' }),
    ).toBeTruthy();
    expect(
      screen.queryByText(/This station hasn’t run a canary yet/),
    ).toBeNull();
  });

  it('says it could not load the canaries, not that none ran', () => {
    canaries.mockReturnValue({
      ...loaded([]),
      data: undefined,
      errorUpdateCount: 1,
      error: new Error('Network'),
    });

    render(<StationCanary teamId="team_1" stationId="station_1" />);

    expect(screen.getByText(/Couldn’t load the station’s canary/)).toBeTruthy();
    expect(
      screen.queryByText(/This station hasn’t run a canary yet/),
    ).toBeNull();
  });

  it('says when no canary has run at the station', () => {
    canaries.mockReturnValue(loaded([]));

    render(<StationCanary teamId="team_1" stationId="station_1" />);

    expect(
      screen.getByText(/This station hasn’t run a canary yet/),
    ).toBeTruthy();
  });
});
