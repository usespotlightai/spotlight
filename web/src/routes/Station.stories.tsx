import type { Meta, StoryObj } from '@storybook/react-vite';

import { choice, type PageArgs, pageStory } from '@/stories/application';

const stationPath = (station: string) =>
  `/w/acme/team/team_platform/lines/line_delivery/stations/${station}`;

type StationArgs = {
  readonly tab: string;
  readonly station: string;
};

const meta = {
  title: 'Team/Lines/Station',
  ...pageStory<StationArgs>({
    at: ({ tab, station }) =>
      tab === 'config'
        ? stationPath(station)
        : `${stationPath(station)}/${tab}`,
    args: {
      tab: 'config',
      station: 'station_implementation',
    },
    argTypes: {
      tab: choice('Tab', {
        config: 'Config',
        activity: 'Activity',
      }),
      station: choice('Station', {
        station_implementation: 'Implementation, with claims',
        station_review: 'Code Review, with no claims',
      }),
    },
  }),
} satisfies Meta<PageArgs & StationArgs>;

export default meta;

export const Station: StoryObj<typeof meta> = {};

export const ConfigNoClaims: StoryObj<typeof meta> = {
  args: { tab: 'config', station: 'station_review' },
};
