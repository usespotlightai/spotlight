import type { Meta, StoryObj } from '@storybook/react-vite';

import type { CanaryResponseDto } from '@/lib/api';
import { CANARIES, runCanary } from '@/mocks/world/canaries';
import { choice, type PageArgs, pageStory } from '@/stories/application';

const stationPath = (station: string) =>
  `/w/acme/team/team_platform/lines/line_delivery/stations/${station}`;

type StationArgs = {
  readonly tab: string;
  readonly station: string;
  readonly canary: 'none' | keyof typeof CANARIES;
};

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
    },
    world: ({ canary }) => {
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
