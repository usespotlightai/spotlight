import { AsyncLocalStorage } from 'node:async_hooks';

const background = new AsyncLocalStorage<true>();

/** Work no person or run waits on, such as a pending job's pass: outbound calls made within it give way to live work. */
export const BackgroundWork = {
  run<T>(work: () => Promise<T>): Promise<T> {
    return background.run(true, work);
  },

  get running(): boolean {
    return background.getStore() === true;
  },
};
