import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { OutsideText } from '@work/domain/services/outside-text';
import { describe, expect, it } from 'vitest';

const MAYA = UserId.of('user_maya');

describe('OutsideText', () => {
  it.each([
    ['nobody known', {}, null, true],
    ['a member', {}, MAYA, false],
    ['Spotlight', { spotlightAuthored: true }, null, false],
    ['the repository', { fromRepository: true }, null, false],
  ])('tells a message of %s', (_who, payload, author, outside) => {
    expect(OutsideText.in({ payload, saysSomething: true, author })).toBe(
      outside,
    );
  });

  it('finds none where nothing was said', () => {
    expect(
      OutsideText.in({ payload: {}, saysSomething: false, author: null }),
    ).toBe(false);
  });
});
