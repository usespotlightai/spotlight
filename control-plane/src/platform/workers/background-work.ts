import { AsyncLocalStorage } from 'node:async_hooks';

const background = new AsyncLocalStorage<true>();

/** Work no person or run waits on, such as a pending job's pass: outbound calls made within it give way to live work. */
export const BackgroundWork = {
  run<T>(work: () => Promise<T>): Promise<T> {
    return background.run(true, work);
  },

  /** Work started from background work that is not its own, such as delivering every context's events: live again. */
  outside<T>(work: () => T): T {
    return background.exit(work);
  },

  get running(): boolean {
    return background.getStore() === true;
  },
};
