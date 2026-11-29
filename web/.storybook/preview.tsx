/// <reference types="vite/client" />

import type { Preview } from '@storybook/react-vite';
import { onlineManager } from '@tanstack/react-query';
import { sb } from 'storybook/test';

import { TooltipProvider } from '../src/components/ui/tooltip';

import '../src/index.css';

sb.mock(import('../src/lib/send.ts'));
sb.mock(import('../src/hooks/api/useSession.ts'));
sb.mock(import('../src/hooks/api/useCreateWorkspaceToken.ts'), { spy: true });

const preview: Preview = {
  decorators: [
    (Story) => (
      <TooltipProvider>
        <div className="@container/pane">
          <Story />
        </div>
      </TooltipProvider>
    ),
  ],
  parameters: {
    layout: 'fullscreen',
    options: {
      storySort: {
        order: [
          'Application',
          'Auth',
          ['Log in', 'Accept invite', 'Authorize device'],
          'Workspace',
          [
            'Shell',
            'Default workspace',
            'Create workspace',
            'GitHub installed',
          ],
          'Inbox',
          ['Items', 'Notices', 'Proposed tasks'],
          'Team',
          [
            'Landing',
            'Agent',
            ['Chats', 'Chat'],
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
    },
  },
  beforeEach: () => {
    onlineManager.setOnline(false);

    return () => onlineManager.setOnline(true);
  },
};

export default preview;
