import { beforeAll } from 'vitest';

const PAGES = import.meta.glob([
  '../routes/*.tsx',
  '!../routes/*.stories.tsx',
  '!../routes/*.test.tsx',
]);

beforeAll(async () => {
  await Promise.all(Object.values(PAGES).map((load) => load()));
}, 120_000);
