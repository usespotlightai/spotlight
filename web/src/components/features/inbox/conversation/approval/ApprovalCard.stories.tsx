import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn } from 'storybook/test';

import { ApprovalCard } from '@/components/features/inbox/conversation/approval/ApprovalCard';
import type { Approval } from '@/lib/approval';

const RESOLVE: Approval = {
  kind: 'tool-call',
  name: 'sentry.resolve-issue',
  because: 'It resolves the issue in Sentry for the whole organization.',
  inputs: [{ name: 'issue', value: 'TIDEPOOL-API-1' }],
  status: 'pending',
  edited: null,
  intent: 'resolve the issue in Sentry, now that the fix is live',
  askedOf: null,
};

const EVIDENCE =
  'resolve the issue in Sentry: fix bd714c6e98b3 went live at 22:16:50 UTC. Since then GET /services/1/stats ran 5 times without an error, the last one at 22:23:02. Sentry’s last event is from 22:16:40, before the deploy. The health checks of the api pass and no alert fires';

const meta = {
  title: 'Inbox/Approval/Card',
  component: ApprovalCard,
  args: { approval: RESOLVE, pending: false, onDecide: fn() },
  decorators: [
    (Story) => (
      <div className="max-w-2xl">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ApprovalCard>;

export default meta;

type Story = StoryObj<typeof meta>;

export const ShortReason: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole('button', { name: 'Approve sentry.resolve-issue' }),
    );
    await expect(args.onDecide).toHaveBeenCalledWith({
      approve: true,
      body: '',
    });
  },
};

export const LongReason: Story = {
  args: { approval: { ...RESOLVE, intent: EVIDENCE } },
  play: async ({ canvas }) => {
    const reason = canvas.getByText(/no alert fires\?$/);

    await expect(reason.scrollWidth).toBeLessThanOrEqual(reason.clientWidth);
    await expect(reason.clientHeight).toBeGreaterThan(40);
  },
};

export const LongWordInANarrowCard: Story = {
  args: {
    approval: {
      ...RESOLVE,
      intent: `open https://sentry.io/${'a'.repeat(300)}`,
    },
  },
  decorators: [
    (Story) => (
      <div className="w-80">
        <Story />
      </div>
    ),
  ],
  play: async ({ canvas }) => {
    const reason = canvas.getByText(/^Open https/);

    await expect(reason.scrollWidth).toBeLessThanOrEqual(reason.clientWidth);
  },
};

export const NoReason: Story = {
  args: { approval: { ...RESOLVE, intent: null } },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(RESOLVE.because)).toBeVisible();
  },
};

export const Approved: Story = {
  args: {
    approval: { ...RESOLVE, status: 'approved', intent: EVIDENCE },
    onDecide: undefined,
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole('heading', { name: 'Request approved' }),
    ).toBeVisible();
  },
};
