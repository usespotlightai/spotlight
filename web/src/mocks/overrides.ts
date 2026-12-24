import type { RequestHandler } from 'msw';

import { handlers } from '@/mocks/handlers';

let overrides: readonly RequestHandler[] = [];

export const useHandlers = (...added: readonly RequestHandler[]): void => {
  overrides = [...added, ...overrides];
};

export const resetHandlers = (): void => {
  overrides = [];
};

export const storyHandlers = (): readonly RequestHandler[] => [
  ...overrides,
  ...handlers,
];
