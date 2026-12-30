import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';

import type { CanaryResponseDto } from '@/lib/api';
import { CANARIES, runCanary } from '@/mocks/world/canaries';
import { keepNewestRunsAt } from '@/mocks/world/insights-history';
import { offerSandboxes } from '@/mocks/world/settings';
import {
  ANSWER_REPLAYS,
  answerReplayAt,
} from '@/mocks/world/station-calibration';
import {
  calibrateAt,
  CALIBRATION_PAUSED,
  CALIBRATION_WAITING,
  CALIBRATION_WAITING_FOR_POOL,
} from '@/mocks/world/station-running-replays';
import {
  awaitAcceptedRunsAt,
  holdReplaysAt,
  pauseCalibrationAt,
} from '@/mocks/world/station-searchability';
import { choice, type PageArgs, pageStory } from '@/stories/application';

const stationPath = (station: string) =>
  `/w/acme/team/team_platform/lines/line_delivery/stations/${station}`;

type StationArgs = {
  readonly tab: string;
  readonly station: string;
  readonly canary: 'none' | keyof typeof CANARIES;
  readonly runs: 'seeded' | 'few' | 'none';
  readonly replays: 'seeded' | 'none';
  readonly calibration: 'seeded' | 'waiting' | 'paused' | 'sandboxes-off';
  readonly answer: 'seeded' | keyof typeof ANSWER_REPLAYS;
};

const KEPT_RUNS = { few: 3, none: 0 } as const;

const canaryOf = (canary: StationArgs['canary']): CanaryResponseDto | null =>
  canary === 'none' ? null : CANARIES[canary];

const meta = {
  title: 'Team/Lines/Station',
  ...pageStory<StationArgs>({
    at: ({ tab, station }) =>
      tab === 'activity'
        ? stationPath(station)
        : `${stationPath(station)}/${tab}`,
    args: {
      tab: 'activity',
      station: 'station_implementation',
      canary: 'none',
      runs: 'seeded',
      replays: 'seeded',
      calibration: 'seeded',
      answer: 'seeded',
    },
    argTypes: {
      tab: choice('Tab', {
        activity: 'Activity',
        config: 'Config',
      }),
      station: choice('Station', {
        station_implementation: 'Implementation, with claims',
        station_review: 'Code Review, with no claims',
        station_triage: 'Triage, replays off live',
        station_spec: 'Spec, with searches off',
      }),
      canary: choice('Canary', {
        none: 'None has run',
        running: 'Running',
        costlier: 'Failed on cost',
      }),
      runs: choice('Runs', {
        seeded: 'Many',
        few: 'A few, none accepted',
        none: 'None yet',
      }),
      replays: choice('Replays', {
        seeded: 'As seeded',
        none: 'No run to replay',
      }),
      calibration: choice('Calibration', {
        seeded: 'As seeded',
        waiting: 'Running, and its judging can’t start',
        paused: 'Paused, and searches wait for it',
        'sandboxes-off': 'Running, and sandboxes are off',
      }),
      answer: choice('Replay with the answer', {
        seeded: 'As seeded',
        running: 'Running',
        finished: 'Finished',
      }),
    },
    world: ({ canary, runs, replays, calibration, answer, station }) => {
      if (replays === 'none') {
        holdReplaysAt(station);
      }
      if (runs !== 'seeded') {
        keepNewestRunsAt(station, KEPT_RUNS[runs]);
      }
      if (runs === 'few') {
        awaitAcceptedRunsAt(station);
      }
      if (calibration === 'waiting') {
        calibrateAt(station, CALIBRATION_WAITING);
      }
      if (calibration === 'paused') {
        calibrateAt(station, CALIBRATION_PAUSED);
        pauseCalibrationAt(station);
      }
      if (calibration === 'sandboxes-off') {
        offerSandboxes();
        calibrateAt(station, CALIBRATION_WAITING_FOR_POOL);
      }
      if (answer !== 'seeded') {
        answerReplayAt(station, ANSWER_REPLAYS[answer]);
      }
      const shown = canaryOf(canary);
      if (shown) {
        runCanary(shown);
      }
    },
  }),
} satisfies Meta<PageArgs & StationArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

const shows =
  (text: string | RegExp): Story['play'] =>
  async ({ canvas }) => {
    await expect(await canvas.findByText(text)).toBeVisible();
  };

export const Station: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Implementation' }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('heading', { name: 'Latest runs on this config' }),
    ).toBeVisible();
  },
};

export const Config: Story = {
  args: { tab: 'config' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Before you change code' }),
    ).toBeVisible();
  },
};

export const ConfigNoClaims: Story = {
  args: { tab: 'config', station: 'station_review' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(/do what the accepted change did\?/),
    ).toBeVisible();
    await expect(canvas.getByRole('heading', { name: 'Judge' })).toBeVisible();
  },
};

export const ActivityCanaryRunning: Story = {
  args: { tab: 'activity', canary: 'running' },
  play: shows('Running on 30% of tasks'),
};

export const ActivityCanaryCostlier: Story = {
  args: { tab: 'activity', canary: 'costlier' },
  play: shows(/additional cost of the new configuration exceeded the limit/),
};

export const ActivityCalibrationWaiting: Story = {
  args: { tab: 'activity', calibration: 'waiting' },
  play: async ({ canvas, userEvent }) => {
    const open = within(
      await canvas.findByRole('list', { name: 'Open at this station' }),
    );
    // The patterns the station waits on come first and fill the short list.
    await userEvent.click(canvas.getByRole('button', { name: /^Show all/ }));
    await expect(open.getByText('Calibrating the station')).toBeVisible();
    await expect(
      open.getByText(
        /Connect a compatible pool or host to start this judging run\./,
      ),
    ).toBeVisible();
  },
};

export const ActivityCalibrationPaused: Story = {
  args: { tab: 'activity', calibration: 'paused' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Paused: raise its ceiling to $19.00.'),
    ).toBeVisible();
    await expect(
      canvas.getByText(
        /Searches at this station wait until this calibration finishes/,
      ),
    ).toBeVisible();
  },
};

export const ActivityCalibrationWaitingForSandboxes: Story = {
  args: { tab: 'activity', calibration: 'sandboxes-off' },
  play: async ({ canvas, userEvent }) => {
    const open = within(
      await canvas.findByRole('list', { name: 'Open at this station' }),
    );
    await userEvent.click(canvas.getByRole('button', { name: /^Show all/ }));
    await expect(
      await open.findByRole('link', { name: 'Turn on Cloud sandboxes' }),
    ).toBeVisible();
  },
};

export const ActivityNotSearchable: Story = {
  args: { tab: 'activity', station: 'station_triage' },
  play: shows(/Replay results differ from live runs/),
};

export const ActivitySearchesOff: Story = {
  args: { tab: 'activity', station: 'station_spec' },
  play: shows(/Searches are off for this station/),
};

export const ActivityAnswerRunning: Story = {
  args: { tab: 'activity', station: 'station_spec', answer: 'running' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Measuring with the answer'),
    ).toBeVisible();
    await expect(canvas.getByText(/\$1\.84 of \$21\.00 spent$/)).toBeVisible();
  },
};

export const ActivityAnswerFinished: Story = {
  args: { tab: 'activity', station: 'station_spec', answer: 'finished' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Room to improve: up to +25 pts'),
    ).toBeVisible();
    await expect(canvas.getByText(/\$7\.42 of \$21\.00 spent$/)).toBeVisible();
    await expect(
      canvas.getByText(/Searches are off for this station/),
    ).toBeVisible();
  },
};

export const ActivityNoJudge: Story = {
  args: { tab: 'activity', station: 'station_review' },
  play: shows(/The station has no judge/),
};

export const ActivityNothingToReplay: Story = {
  args: { tab: 'activity', station: 'station_review', replays: 'none' },
  play: shows(/No runs at this station qualify for replay/),
};

export const ActivityNoRuns: Story = {
  args: { tab: 'activity', runs: 'none' },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('No runs yet')).toBeVisible();
    await expect(
      canvas.queryByRole('heading', { name: 'What needs attention' }),
    ).toBeNull();
  },
};

export const ActivityNoRunsNoJudge: Story = {
  args: { tab: 'activity', station: 'station_review', runs: 'none' },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('No runs yet')).toBeVisible();
    await expect(canvas.getByText(/The station has no judge/)).toBeVisible();
  },
};

export const ActivityFewRuns: Story = {
  args: { tab: 'activity', runs: 'few' },
  play: shows(/No accepted runs to replay/),
};

export const Empty: Story = {
  args: { state: 'empty' },
  play: shows('No runs yet'),
};

export const Loading: Story = {
  args: { state: 'loading' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('status', { name: 'Loading station' }),
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  args: { state: 'error' },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('Couldn’t load the station.'),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Try again' }),
    ).toBeVisible();
  },
};
