import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn } from 'storybook/test';

import { AnswerReplay } from '@/components/features/stations/activity/AnswerReplay';
import type { StationOracleResponseDto } from '@/lib/api';
import {
  ANSWER_REPLAYS,
  stationCalibrationOf,
} from '@/mocks/world/station-calibration';

const reading = (oracle: StationOracleResponseDto | null) => ({
  data: { ...stationCalibrationOf('station_implementation'), oracle },
  error: null,
  isPending: false,
  errorUpdateCount: 0,
  isFetching: false,
  refetch: fn(),
});

const UNREAD = {
  live: null,
  withAnswer: null,
  gain: null,
  roomToImprove: null,
} as const;

const meta = {
  component: AnswerReplay,
  args: { calibration: reading(ANSWER_REPLAYS.finished) },
} satisfies Meta<typeof AnswerReplay>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Finished: Story = {
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText('Room to improve: Up to +25 pts with the answer'),
    ).toBeVisible();
  },
};

export const Running: Story = {
  args: { calibration: reading(ANSWER_REPLAYS.running) },
  play: async ({ canvas }) => {
    await expect(canvas.getByText('Measuring with the answer')).toBeVisible();
  },
};

export const CeilingReached: Story = {
  args: {
    calibration: reading({
      ...ANSWER_REPLAYS.finished,
      ...UNREAD,
      state: 'ceiling-reached',
    }),
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText('Couldn’t measure with the answer'),
    ).toBeVisible();
  },
};

export const NoneStarted: Story = {
  args: { calibration: reading(null) },
  play: async ({ canvas }) => {
    await expect(canvas.queryByRole('list')).toBeNull();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: {
    calibration: {
      ...reading(null),
      data: undefined,
      error: new Error('The server answered 500.'),
      errorUpdateCount: 1,
    },
  },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Try again' }));
    await expect(args.calibration.refetch).toHaveBeenCalled();
  },
};
