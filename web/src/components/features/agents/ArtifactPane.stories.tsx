import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import { type ComponentProps, useState } from 'react';
import { MemoryRouter } from 'react-router';
import { expect, fn, screen, waitFor, within } from 'storybook/test';

import { ArtifactPane } from '@/components/features/agents/ArtifactPane';
import { PANE_CARD } from '@/components/shared/pane-card';
import { Toaster } from '@/components/ui/toast';
import { cn } from '@/lib/utils';
import { setScenario } from '@/mocks/scenario';
import { PLATFORM_ID } from '@/mocks/world';
import {
  ARCHIVE,
  BUILD_TIMES,
  DASHBOARD,
  FLAKY_TESTS,
  LOG,
} from '@/mocks/world/artifacts';

function PaneStage(props: ComponentProps<typeof ArtifactPane>) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );

  return (
    <QueryClientProvider client={client}>
      <Toaster>
        <MemoryRouter>
          <div className="flex h-screen max-w-120 p-2">
            <div className={cn(PANE_CARD, 'flex-1')}>
              <ArtifactPane {...props} />
            </div>
          </div>
        </MemoryRouter>
      </Toaster>
    </QueryClientProvider>
  );
}

const meta = {
  title: 'Team/Agents/Artifact',
  component: ArtifactPane,
  args: {
    teamId: PLATFORM_ID,
    artifactId: FLAKY_TESTS.id,
    backTo: null,
    onLeave: fn(),
  },
  beforeEach: () => {
    onlineManager.setOnline(true);
    setScenario({});
  },
  render: (args) => <PaneStage {...args} />,
} satisfies Meta<typeof ArtifactPane>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Markdown: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(/^Four tests caused 31/),
    ).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Copy link' }),
    ).toBeVisible();
    await expect(
      canvas.queryByRole('button', { name: 'Share with team' }),
    ).toBeNull();
  },
};

export const WebPage: Story = {
  args: { artifactId: DASHBOARD.id },
  play: async ({ canvas }) => {
    const frame = await canvas.findByTitle('Builds this week');
    await expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
  },
};

export const PlainText: Story = {
  args: { artifactId: LOG.id },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(/webhook retries back off: failed/),
    ).toBeVisible();
  },
};

export const OtherFile: Story = {
  args: { artifactId: ARCHIVE.id },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('failed-runs.zip')).toBeVisible();
    await expect(
      canvas.getByRole('button', { name: 'Download' }),
    ).toBeEnabled();
  },
};

export const Sharing: Story = {
  args: { artifactId: BUILD_TIMES.id },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Share with team' }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Share Where build time goes with the team?',
    });
    await expect(
      within(dialog).getByText('The team also sees later versions.'),
    ).toBeInTheDocument();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Share with team' }),
    );
    await expect(
      await canvas.findByRole('button', { name: 'Copy link' }),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  },
};

export const Deleting: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'More actions' }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Delete artifact' }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Delete Flaky tests this month?',
    });
    await expect(
      within(dialog).getByText(
        'This deletes all its versions. You can’t undo this.',
      ),
    ).toBeInTheDocument();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Delete artifact' }),
    );
    await waitFor(() => expect(args.onLeave).toHaveBeenCalled());
  },
};

export const DeletingFails: Story = {
  beforeEach: () => setScenario({ actions: 'fail' }),
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'More actions' }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Delete artifact' }),
    );
    const confirm = await screen.findByRole('button', {
      name: 'Delete artifact',
    });
    await userEvent.click(confirm);
    await waitFor(() => expect(confirm).toBeEnabled());
    await expect(args.onLeave).not.toHaveBeenCalled();
  },
};

export const FullScreen: Story = {
  args: { artifactId: DASHBOARD.id },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'More actions' }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Full screen' }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Builds this week',
    });
    await expect(
      await within(dialog).findByTitle('Builds this week'),
    ).toHaveAttribute('sandbox', 'allow-scripts');
  },
};

export const NotFound: Story = {
  args: { artifactId: 'artifact_deleted' },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Artifact not found')).toBeVisible();
    await expect(canvas.getByText('It may have been deleted.')).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: 'Error',
  beforeEach: () => setScenario({ state: 'error' }),
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('The artifact could not be loaded.'),
    ).toBeVisible();
  },
};
