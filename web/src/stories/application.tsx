import type { ArgTypes, ReactRenderer } from '@storybook/react-vite';
import { onlineManager } from '@tanstack/react-query';
import type { Location } from 'react-router';
import type {
  ArgsStoryFn,
  BeforeEach,
  PlayFunction,
} from 'storybook/internal/types';
import { within } from 'storybook/test';

import { keysOf } from '@/lib/one-of';
import {
  ACCOUNTS,
  ACTIONS,
  type Account,
  type Actions,
  PAGE_STATES,
  type PageState,
  type StateScope,
  setScenario,
} from '@/mocks/scenario';
import type { Interaction } from '@/stories/interaction';
import { MockApplication } from '@/stories/MockApplication';
import { resumed } from '@/stories/visit';
import { partial } from '@/test/partial';
import { preloadVisiblePages } from '@/visible-pages';

export type PageArgs = {
  readonly state: PageState;
  readonly account: Account;
  readonly actions: Actions;
};

type Where = string | Partial<Location>;

const pathnameOf = (where: Where): string =>
  typeof where === 'string'
    ? (where.split(/[?#]/)[0] ?? where)
    : (where.pathname ?? '/');

type PageStory<Extra> = {
  readonly at: Where | ((args: PageArgs & Extra) => Where);
  readonly scope?: StateScope | ((args: PageArgs & Extra) => StateScope);
  readonly args?: Partial<PageArgs> & Extra;
  readonly argTypes?: Partial<ArgTypes<Extra>>;
  readonly play?: (args: PageArgs & Extra) => Interaction | undefined;
  readonly states?: readonly PageState[];
  readonly world?: (args: PageArgs & Extra) => void;
};

const STATE_LABELS: Record<PageState, string> = {
  data: 'With data',
  empty: 'Empty',
  loading: 'Loading',
  error: 'Error',
};

const stateControl = (states: readonly PageState[]) =>
  states.length > 1
    ? {
        name: 'State',
        options: states,
        control: { type: 'inline-radio' as const, labels: STATE_LABELS },
      }
    : { table: { disable: true } };

const PAGE_ARG_TYPES: Partial<ArgTypes<PageArgs>> = {
  account: {
    name: 'Signed in as',
    options: ACCOUNTS,
    control: {
      type: 'inline-radio',
      labels: {
        owner: 'Owner',
        member: 'Member',
        'no-workspace': 'No workspace yet',
        'signed-out': 'Signed out',
      },
    },
  },
  actions: {
    name: 'Actions',
    options: ACTIONS,
    control: {
      type: 'inline-radio',
      labels: { succeed: 'Succeed', fail: 'Fail' },
    },
  },
};

type Choice<Value extends string> = {
  readonly name: string;
  readonly options: Value[];
  readonly control: {
    readonly type: 'select';
    readonly labels: Record<Value, string>;
  };
};

export const choice = <Value extends string>(
  name: string,
  labels: Record<Value, string>,
): Choice<Value> => ({
  name,
  options: keysOf(labels),
  control: { type: 'select', labels },
});

type Toggle = { readonly name: string; readonly control: 'boolean' };

export const toggle = (name: string): Toggle => ({
  name,
  control: 'boolean' as const,
});

const DEFAULT_ARGS: PageArgs = {
  state: 'data',
  account: 'owner',
  actions: 'succeed',
};

type PageStoryOf<Extra> = {
  readonly args: PageArgs & Extra;
  readonly argTypes: Partial<ArgTypes<PageArgs>> & Partial<ArgTypes<Extra>>;
  readonly beforeEach: BeforeEach<ReactRenderer, PageArgs & Extra>;
  readonly render: ArgsStoryFn<ReactRenderer, PageArgs & Extra>;
  readonly play: PlayFunction<ReactRenderer, PageArgs & Extra>;
};

export const pageStory = <Extra extends object = object>({
  at,
  scope = 'page',
  args,
  argTypes,
  play,
  states = PAGE_STATES,
  world,
}: PageStory<Extra>): PageStoryOf<Extra> => ({
  args: { ...DEFAULT_ARGS, ...(args ?? partial<Extra>({})) },
  argTypes: {
    ...PAGE_ARG_TYPES,
    state: stateControl(states),
    ...(argTypes ?? partial<ArgTypes<Extra>>({})),
  },
  beforeEach: async ({ args: all, id }) => {
    onlineManager.setOnline(true);
    const { state, account, actions } = all;
    setScenario({
      state,
      account,
      actions,
      scope: typeof scope === 'function' ? scope(all) : scope,
    });
    world?.(all);

    const start = typeof at === 'function' ? at(all) : at;
    await preloadVisiblePages(pathnameOf(resumed(id, start)));
  },
  render: (all, { id }) => {
    const start = typeof at === 'function' ? at(all) : at;

    return (
      <MockApplication key={JSON.stringify(all)} at={resumed(id, start)} />
    );
  },
  play: async ({ args: all, userEvent: user }) => {
    await play?.(all)?.(within(document.body), user);
  },
});
