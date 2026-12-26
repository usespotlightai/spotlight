import type { Meta, StoryObj } from '@storybook/react-vite';
import { onlineManager } from '@tanstack/react-query';
import { expect } from 'storybook/test';

import { setScenario } from '@/mocks/scenario';
import { OnboardingStage } from '@/stories/OnboardingStage';

const meta = {
  title: 'Team/Agents/Onboarding',
  component: OnboardingStage,
  beforeEach: () => {
    onlineManager.setOnline(true);
    setScenario({});
  },
} satisfies Meta<typeof OnboardingStage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const NameYourFirstAgent: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('heading', { name: 'Name your first agent' }),
    ).toBeVisible();
    await expect(canvas.getByRole('textbox', { name: 'Name' })).toHaveFocus();
    await expect(
      canvas.getByRole('button', { name: 'Continue' }),
    ).toBeDisabled();
  },
};

export const ChoosingALook: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(
      await canvas.findByRole('textbox', { name: 'Name' }),
      'Ada Love',
    );
    await expect(canvas.getByRole('textbox', { name: 'Name' })).toHaveValue(
      'AdaLove',
    );
    await userEvent.click(canvas.getByRole('radio', { name: 'Clover' }));
    await userEvent.click(canvas.getByRole('radio', { name: 'Purple' }));
    await expect(canvas.getByRole('radio', { name: 'Clover' })).toBeChecked();
    await expect(canvas.getByRole('radio', { name: 'Purple' })).toBeChecked();
  },
};

export const MeetingYourAgent: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(
      await canvas.findByRole('textbox', { name: 'Name' }),
      'Juno{Enter}',
    );
    await expect(
      await canvas.findByText('To start Juno, connect a host.'),
    ).toBeVisible();
    await expect(
      canvas.getByRole('link', { name: 'Go to runners' }),
    ).toBeVisible();
  },
};
