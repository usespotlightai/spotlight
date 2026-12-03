import {
  heldTwinsOf,
  readyTwinOf,
  settledStacks,
  supersededIn,
} from '@change-review/domain/services/held-stacks';
import {
  draftedStack,
  heldStack,
} from '@change-review/testing/held-stacks.fake-spec';
import { describe, expect, it } from 'vitest';

const idsOf = (stacks: readonly { readonly id: { value: string } }[]) =>
  stacks.map((each) => each.id.value);

describe('held stacks', () => {
  it('drafts the newest stack of each repository once the work settles, and leaves superseded ones held', () => {
    const stacks = [
      heldStack('first', { minute: 1 }),
      heldStack('second', { minute: 2, line: 'invitation table, v2' }),
      heldStack('api', { minute: 1, repository: 'api' }),
    ];

    expect(idsOf(settledStacks(stacks))).toEqual(['second', 'api']);
  });

  it('wants nothing where the newest stack is already drafted', () => {
    expect(
      settledStacks([
        heldStack('first', { minute: 1 }),
        draftedStack(heldStack('second', { minute: 2 })),
      ]),
    ).toEqual([]);
  });

  it('finds the held stacks of the same change as a drafted one, and the drafted stack a held one can copy', () => {
    const ready = draftedStack(heldStack('latest', { minute: 3 }));
    const same = heldStack('same', { minute: 1 });
    const other = heldStack('other', { minute: 2, line: 'something else' });
    const stacks = [same, other, ready];

    expect(idsOf(heldTwinsOf(ready, stacks))).toEqual(['same']);
    expect(heldTwinsOf(same, stacks)).toEqual([]);
    expect(readyTwinOf(same, stacks)?.id.value).toBe('latest');
    expect(readyTwinOf(other, stacks)).toBeNull();
  });

  it('tells a stack a newer one of its repository superseded from the newest', () => {
    const older = heldStack('older', { minute: 1 });
    const newer = heldStack('newer', { minute: 2 });
    const api = heldStack('api', { minute: 3, repository: 'api' });
    const stacks = [older, newer, api];

    expect(supersededIn(older, stacks)).toBe(true);
    expect(supersededIn(newer, stacks)).toBe(false);
    expect(supersededIn(api, stacks)).toBe(false);
  });
});
