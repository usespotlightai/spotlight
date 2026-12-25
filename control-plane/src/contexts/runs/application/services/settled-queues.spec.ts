import { SettledQueues } from '@runs/application/services/settled-queues';
import { describe, expect, it } from 'vitest';

const NOON = new Date('2026-09-24T12:00:00.000Z');

const after = (minutes: number): Date =>
  new Date(NOON.getTime() + minutes * 60_000);

describe('SettledQueues', () => {
  it('is due for another look 5 to 10 minutes after it settled, and still knows its inputs then', () => {
    const queues = new SettledQueues();

    queues.settle('ws_1', 'inputs', NOON);

    expect(queues.isDueAgain('ws_1', after(4.99))).toBe(false);
    expect(queues.isDueAgain('ws_1', after(10))).toBe(true);
    expect(queues.isSettledWith('ws_1', 'inputs')).toBe(true);
    expect(queues.isSettledWith('ws_1', 'others')).toBe(false);
  });

  it('counts the time anew each time it settles', () => {
    const queues = new SettledQueues();

    queues.settle('ws_1', 'inputs', NOON);
    queues.settle('ws_1', 'inputs', after(10));

    expect(queues.isDueAgain('ws_1', after(14.99))).toBe(false);
    expect(queues.isDueAgain('ws_1', after(20))).toBe(true);
  });

  it('spreads the next look of workspaces that settled at the same moment', () => {
    const queues = new SettledQueues();
    const workspaces = Array.from({ length: 3_000 }, (_, at) => `ws_${at}`);
    const dueIn = new Map<number, number>();

    for (const each of workspaces) {
      queues.settle(each, 'inputs', NOON);
    }

    for (const each of workspaces) {
      let second = 0;

      while (second < 600 && !queues.isDueAgain(each, after(second / 60))) {
        second += 1;
      }

      dueIn.set(second, (dueIn.get(second) ?? 0) + 1);
    }

    // 3,000 workspaces over 300 seconds are 10 in each second.
    expect(Math.max(...dueIn.values())).toBeLessThanOrEqual(15);
  });

  it('keeps nothing of a workspace with no work that waits', () => {
    const queues = new SettledQueues();

    queues.settle('ws_1', 'inputs', NOON);
    queues.settle('ws_2', 'inputs', NOON);
    queues.keepOnly(new Set(['ws_2']));

    expect(queues.isSettledWith('ws_1', 'inputs')).toBe(false);
    expect(queues.isSettledWith('ws_2', 'inputs')).toBe(true);
  });
});
