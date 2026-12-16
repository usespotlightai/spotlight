import type { Meta, StoryObj } from '@storybook/react-vite';

import type { CanaryResponseDto } from '@/lib/api';
import { CANARIES, runCanary } from '@/mocks/world/canaries';
import { keepNewestRunsAt } from '@/mocks/world/insights-history';
import {
  awaitAcceptedRunsAt,
  holdReplaysAt,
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
    },
    world: ({ canary, runs, replays, station }) => {
      if (replays === 'none') {
        holdReplaysAt(station);
      }
      if (runs !== 'seeded') {
        keepNewestRunsAt(station, KEPT_RUNS[runs]);
      }
      if (runs === 'few') {
        awaitAcceptedRunsAt(station);
      }
      const shown = canaryOf(canary);
      if (shown) {
        runCanary(shown);
      }
    },
  }),
} satisfies Meta<PageArgs & StationArgs>;

export default meta;

export const Station: StoryObj<typeof meta> = {};

export const ConfigNoClaims: StoryObj<typeof meta> = {
  args: { tab: 'config', station: 'station_review' },
};

export const ActivityCanaryRunning: StoryObj<typeof meta> = {
  args: { tab: 'activity', canary: 'running' },
};

export const ActivityCanaryCostlier: StoryObj<typeof meta> = {
  args: { tab: 'activity', canary: 'costlier' },
};

export const ActivityNotSearchable: StoryObj<typeof meta> = {
  args: { tab: 'activity', station: 'station_triage' },
};

export const ActivitySearchesOff: StoryObj<typeof meta> = {
  args: { tab: 'activity', station: 'station_spec' },
};

export const ActivityNoJudge: StoryObj<typeof meta> = {
  args: { tab: 'activity', station: 'station_review' },
};

export const ActivityNothingToReplay: StoryObj<typeof meta> = {
  args: { tab: 'activity', station: 'station_review', replays: 'none' },
};

export const ActivityNoRuns: StoryObj<typeof meta> = {
  args: { tab: 'activity', runs: 'none' },
};

export const ActivityNoRunsNoJudge: StoryObj<typeof meta> = {
  args: { tab: 'activity', station: 'station_review', runs: 'none' },
};

export const ActivityFewRuns: StoryObj<typeof meta> = {
  args: { tab: 'activity', runs: 'few' },
};
