import { ToolAlreadyUsedError } from '@work/application/errors/tool-already-used.error';
import { describe, expect, it } from 'vitest';

describe('ToolAlreadyUsedError', () => {
  it.each(['', 'x'])('shows no half of an emoji after %j', (before) => {
    expect(
      new ToolAlreadyUsedError('mail', before + '🚀'.repeat(400)).message,
    ).toMatch(/: "x?(?:🚀)+…$/u);
  });
});
