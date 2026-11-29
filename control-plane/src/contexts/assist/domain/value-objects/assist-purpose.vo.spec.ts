import { InvalidAssistSessionError } from '@assist/domain/exceptions/invalid-assist-session.error';
import { AssistPurpose } from '@assist/domain/value-objects/assist-purpose.vo';
import { describe, expect, it } from 'vitest';

describe('AssistPurpose', () => {
  it.each(['replays.change-judge', 'change-review.change-stack'])(
    'takes a purpose named after the context that orders it: %s',
    (purpose) => {
      expect(AssistPurpose.of(purpose).value).toBe(purpose);
    },
  );

  it.each([
    'judge',
    'insights.',
    '.judge',
    'Replays.change-judge',
    'replays.change-judge.v1',
  ])('refuses %s', (purpose) => {
    expect(() => AssistPurpose.of(purpose)).toThrow(InvalidAssistSessionError);
  });

  it.each([
    ['insights.judge', 'insights'],
    ['change-review.change-stack', 'change-review'],
  ])('names the context that orders %s', (purpose, context) => {
    expect(AssistPurpose.of(purpose).context).toBe(context);
  });

  it('is equal to a purpose of the same name', () => {
    expect(
      AssistPurpose.of('replays.change-judge').equals(
        AssistPurpose.of('replays.change-judge'),
      ),
    ).toBe(true);
    expect(
      AssistPurpose.of('replays.change-judge').equals(
        AssistPurpose.of('insights.pair-judge'),
      ),
    ).toBe(false);
  });
});
