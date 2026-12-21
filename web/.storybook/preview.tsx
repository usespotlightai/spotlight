/// <reference types="vite/client" />

import type { Preview } from '@storybook/react-vite';
import { onlineManager } from '@tanstack/react-query';
import { configure, sb } from 'storybook/test';

import { TooltipProvider } from '../src/components/ui/tooltip';
import { resetHandlers } from '../src/mocks/overrides';
import { forgetBrowserState } from '../src/stories/browser-state';

import '../src/index.css';

configure({ asyncUtilTimeout: 5_000 });

sb.mock(import('../src/lib/send.ts'));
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
  },
  beforeEach: async () => {
    resetHandlers();
    await forgetBrowserState();
    onlineManager.setOnline(false);

    return () => onlineManager.setOnline(true);
  },
};

export default preview;
