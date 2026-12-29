import { describe, expect, it } from 'vitest';

import { createCacheMerge } from '@/lib/shared-cache';

const saved = (...queries: readonly (readonly [string, number])[]) =>
  JSON.stringify({
    buster: '1',
    timestamp: 1000,
    clientState: {
      mutations: [],
      queries: queries.map(([queryHash, dataUpdatedAt]) => ({
        queryKey: [queryHash],
        queryHash,
        state: { data: `${queryHash}@${dataUpdatedAt}`, dataUpdatedAt },
      })),
    },
  });

const dataIn = (client: string): readonly string[] =>
  [...client.matchAll(/"data":"([^"]+)"/g)].map(([, data]) => data);

const tab = (owner = 'ada') =>
  createCacheMerge({ owner: () => owner, maxAge: 500 });

describe('the saved cache of several tabs', () => {
  it('keeps what only the other tab loaded, and the newer of what both have', () => {
    const theirs = tab()(saved(['memory', 900], ['runs', 950]), undefined);

    expect(dataIn(tab()(saved(['inbox', 990], ['runs', 940]), theirs))).toEqual(
      ['inbox@990', 'memory@900', 'runs@950'],
    );
  });

  it('still keeps it at the next saves of this tab', () => {
    const theirs = tab()(saved(['memory', 900]), undefined);
    const mine = tab();
    const first = mine(saved(['inbox', 990]), theirs);
    const second = mine(saved(['inbox', 995]), first);

    expect(dataIn(mine(saved(['inbox', 999]), second))).toEqual([
      'inbox@999',
      'memory@900',
    ]);
  });

  it('drops what this tab dropped when no other tab saved meanwhile', () => {
    const mine = tab();
    const before = mine(saved(['inbox', 990], ['runs', 940]), undefined);

    expect(dataIn(mine(saved(['inbox', 990]), before))).toEqual(['inbox@990']);
  });

  it('takes nothing that is too old', () => {
    const theirs = tab()(saved(['memory', 400]), undefined);

    expect(dataIn(tab()(saved(['inbox', 990]), theirs))).toEqual(['inbox@990']);
  });

  it('takes nothing of another person', () => {
    const theirs = tab('bea')(saved(['memory', 900]), undefined);

    expect(dataIn(tab('ada')(saved(['inbox', 990]), theirs))).toEqual([
      'inbox@990',
    ]);
  });
});
