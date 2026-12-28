import { allInjected } from '@platform/cqrs/all-injected';
import { describe, expect, it } from 'vitest';

class Handler {
  constructor(
    readonly chats: string,
    readonly clock: string,
  ) {}
}

describe('allInjected', () => {
  it('refuses a binding that leaves out a dependency', () => {
    expect(() => allInjected(Handler, ['CHATS'])).toThrow(
      'Handler takes 2 dependencies, but its binding gives it 1',
    );
  });

  it('accepts a binding with all of them', () => {
    expect(() => allInjected(Handler, ['CHATS', 'CLOCK'])).not.toThrow();
  });
});
