import { AGENT_SPENDING } from '@agents/application/ports/agent-spending.port';
import { HAPPENINGS } from '@agents/application/ports/happenings.port';
import { NOTEBOOKS } from '@agents/application/ports/notebooks.port';
import { ROUTINES } from '@agents/application/ports/routines.port';
import { WAKE_UPS } from '@agents/application/ports/wake-ups.port';
import type { Provider } from '@nestjs/common';

const nothing = (): Promise<void> => Promise.resolve();

const notYet = (): Promise<never> =>
  Promise.reject(new Error('Agents cannot do this yet'));

// Stands in for each port until its own binding replaces it, so that the module boots.
export const INTERIM_PROVIDERS: readonly Provider[] = [
  {
    provide: WAKE_UPS,
    useValue: {
      request: () => Promise.resolve('refused'),
      start: notYet,
      ended: nothing,
      cancel: nothing,
      ofRun: () => Promise.resolve(null),
    },
  },
  {
    provide: ROUTINES,
    useValue: {
      ofAgent: () => Promise.resolve([]),
      plan: notYet,
      change: () => Promise.resolve(null),
      cancel: () => Promise.resolve(false),
    },
  },
  {
    provide: NOTEBOOKS,
    useValue: { current: () => Promise.resolve(null), revise: notYet },
  },
  { provide: AGENT_SPENDING, useValue: { charge: nothing } },
  { provide: HAPPENINGS, useValue: { arrived: nothing } },
];
