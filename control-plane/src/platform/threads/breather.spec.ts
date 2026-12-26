import { Breather } from '@platform/threads/breather';
import { describe, expect, it } from 'vitest';

const busy = (ms: number): void => {
  const until = performance.now() + ms;

  while (performance.now() < until);
};

describe('Breather', () => {
  it('lets other work go first once a piece of time has passed', async () => {
    const breather = new Breather();
    const done: string[] = [];
    setImmediate(() => done.push('other'));

    await breather.pause();
    done.push('at once');
    busy(30);
    await breather.pause();
    done.push('after it');

    expect(done).toEqual(['at once', 'other', 'after it']);
  });

  it('keeps those who share it in their order', async () => {
    const breather = new Breather();
    const started: number[] = [];
    let next = 0;
    const work = async (): Promise<void> => {
      while (next < 40) {
        const at = next;
        next += 1;
        await breather.pause();
        started.push(at);
        busy(at % 4 === 0 ? 26 : 0);
        await Promise.resolve();
      }
    };

    await Promise.all([work(), work(), work(), work()]);

    expect(started).toEqual(Array.from({ length: 40 }, (_, at) => at));
  });
});
