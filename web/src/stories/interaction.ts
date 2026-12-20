import type { StoryContext } from '@storybook/react-vite';
import type { queries, within } from 'storybook/test';

type Screen = ReturnType<typeof within<typeof queries>>;

export type Interaction = (
  screen: Screen,
  user: StoryContext['userEvent'],
) => Promise<void>;
