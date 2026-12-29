import { describe, expect, it } from 'vitest';

import { foundInLists } from '@/lib/found-in-lists';

const run = (id: string, title: string | null) => ({ id, title });
const textOf = (item: { readonly id: string; readonly title: string | null }) =>
  `${item.title ?? ''} ${item.id}`;
const saved = [
  run('a1', 'Fix the login page'),
  run('b2', 'Fix the board'),
  run('c3', null),
];

describe('a search over the saved lists', () => {
  it('finds the items whose title holds each word, without an answer from the server', () => {
    expect(foundInLists('PAGE fix', { saved, textOf })).toEqual([saved[0]]);
  });

  it('finds an item by its id when the text holds it', () => {
    expect(foundInLists('c3', { saved, textOf })).toEqual([saved[2]]);
  });

  it('puts the answer of the server first and shows no item twice', () => {
    const server = [run('b2', 'Fix the board')];

    expect(foundInLists('fix', { server, saved, textOf })).toEqual([
      saved[1],
      saved[0],
    ]);
  });

  it('finds nothing without a search', () => {
    expect(foundInLists(' ', { saved, textOf })).toEqual([]);
  });

  it('shows five items at most', () => {
    const many = Array.from({ length: 9 }, (_, at) => run(`r${at}`, 'Fix'));

    expect(foundInLists('fix', { saved: many, textOf })).toHaveLength(5);
  });
});
