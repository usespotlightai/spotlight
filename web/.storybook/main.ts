import type { StorybookConfig } from '@storybook/react-vite';

const config: StorybookConfig = {
  stories: ['../src/**/*.stories.@(ts|tsx)'],
  framework: '@storybook/react-vite',
  addons: ['@storybook/addon-vitest'],
  staticDirs: ['../public'],
  core: {
    disableTelemetry: true,
  },
  viteFinal: (vite) => ({
    ...vite,
    server: {
      ...vite.server,
      watch: { ...vite.server?.watch, usePolling: true, interval: 300 },
    },
  }),
  storySorts: [
    {
      order: [
        'Application',
        'Auth',
        ['Log in', 'Accept invite', 'Authorize device'],
        'Workspace',
        ['Shell', 'Default workspace', 'Create workspace', 'GitHub installed'],
        'Inbox',
        ['Items', 'Notices', 'Proposed tasks'],
        'Team',
        [
          'Landing',
          'Agent',
          ['Chats', 'Chat'],
          'Agents',
          ['Agent page', 'Sidebar', 'Avatar'],
          'Lines',
          [
            'Board',
            'Station',
            'Replay set',
            'Replay',
            'Search',
            'Task',
            'Task trace',
          ],
          'Runs',
          ['All runs', 'Run', 'Change stack'],
          'Memory',
          'Insights',
          [
            'Overview',
            'Cost',
            'People',
            'Productivity',
            ['Where work waits', 'What the agents ship', 'Pull requests'],
            'Stations',
            [
              'By station',
              'Config changes',
              'Config change outcome',
              'Candidates',
            ],
            'Tools and skills',
            ['Skills and tools', 'Memory'],
            'Patterns',
            ['Pattern'],
            'Runs',
            'Traces',
          ],
        ],
        'Settings',
        [
          'Workspace',
          ['General', 'Members', 'Runners', 'API access'],
          'Team',
          ['General', 'Integrations', 'Skills'],
        ],
      ],
    },
  ],
};

export default config;
