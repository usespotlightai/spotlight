import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { AnswerReplay } from '@/components/features/stations/activity/AnswerReplay';
import type { StationOracleResponseDto } from '@/lib/api';
import {
  ANSWER_REPLAYS,
  stationCalibrationOf,
} from '@/mocks/world/station-calibration';

const LABEL = { name: 'Replay with the answer' };

const shown = (oracle: StationOracleResponseDto | null) =>
  render(
    <AnswerReplay
      calibration={{
        data: { ...stationCalibrationOf('station_1'), oracle },
        error: null,
        isPending: false,
        errorUpdateCount: 0,
        isFetching: false,
        refetch: vi.fn(),
      }}
    />,
  );

describe('AnswerReplay', () => {
  it('says the replay with the answer runs, and what it spent so far', () => {
    shown(ANSWER_REPLAYS.running);

    expect(screen.getByRole('list', LABEL).textContent).toMatch(
      /^Measuring with the answerStarted .+, \$1\.84 of \$21\.00 spentSpotlight replays each run using the live configuration and the answer\./,
    );
  });

  it('says how much room it found once it finished, and what it cost', () => {
    shown(ANSWER_REPLAYS.finished);

    expect(screen.getByRole('list', LABEL).textContent).toMatch(
      /^Room to improve: Up to \+25 pts with the answerEnded .+, \$7\.42 of \$21\.00 spentLive config: 55% on 12 runs\. With the answer: 80%\./,
    );
  });

  it('says it read nothing when it reached its ceiling, and still what it cost', () => {
    shown({
      ...ANSWER_REPLAYS.finished,
      state: 'ceiling-reached',
      live: null,
      withAnswer: null,
      gain: null,
      roomToImprove: null,
    });

    expect(screen.getByRole('list', LABEL).textContent).toMatch(
      /^Couldn’t measure with the answerEnded .+, \$7\.42 of \$21\.00 spent/,
    );
  });

  it('says it read nothing when it finished with no run to compare', () => {
    shown({
      ...ANSWER_REPLAYS.finished,
      live: null,
      withAnswer: null,
      gain: null,
      roomToImprove: null,
    });

    expect(
      screen.getByText(
        'No run with the answer could be compared with its live replay.',
      ),
    ).toBeTruthy();
  });

  it('shows nothing when no replay with the answer started', () => {
    expect(shown(null).container.textContent).toBe('');
  });
});
