import type { Meta, StoryObj } from '@storybook/react-vite';

import { type PageArgs, pageStory, toggle } from '@/stories/application';

type DesktopSignInArgs = {
  readonly linked: boolean;
};

const meta = {
  title: 'Auth/Log in to the desktop app',
  ...pageStory<DesktopSignInArgs>({
    states: ['data'],
    at: ({ linked }) =>
      linked
        ? '/desktop/sign-in?challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'
        : '/desktop/sign-in',
    args: { linked: true },
    argTypes: {
      linked: toggle('Opened from the app'),
    },
  }),
} satisfies Meta<PageArgs & DesktopSignInArgs>;

export default meta;

export const DesktopSignIn: StoryObj<typeof meta> = {
  name: 'Log in to the desktop app',
};
