import { isContextOverflow } from '@runs/infrastructure/journal/context-overflow';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

describe('a harness error that says the context overflowed', () => {
  it.each([
    'Internal error: Prompt is too long',
    'Prompt is too long',
    'API Error: 400 prompt is too long: 213456 tokens > 200000 maximum',
    'input length and `max_tokens` exceed context limit: 180000 + 64000 > 200000',
    "Codex ran out of room in the model's context window. Start a new thread or clear earlier history before retrying.",
    'stream error: context_length_exceeded',
    "This model's maximum context length is 128000 tokens. However, your messages resulted in 130512 tokens.",
    'Your input exceeds the context window of this model. Please adjust your input and try again.',
  ])('recognises %j', (error) => {
    expect(isContextOverflow(error)).toBe(true);
  });

  it.each([
    'Internal error',
    "You've hit your weekly limit · resets 3pm (UTC)",
    'API Error: 529 Overloaded',
    'The tool output was too long to show',
    'max_tokens',
    '',
  ])('does not take %j for an overflow', (error) => {
    expect(isContextOverflow(error)).toBe(false);
  });

  it('does not take a long or multi-line text that only quotes the error', () => {
    expect(
      isContextOverflow(
        'The agent wrote:\nI saw "Prompt is too long" in the logs yesterday.',
      ),
    ).toBe(false);
    expect(isContextOverflow(`${'x'.repeat(400)} Prompt is too long`)).toBe(
      false,
    );
  });

  it('recognises the overflow whatever the harness puts before it', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[A-Za-z ]{0,40}: ?$/),
        fc.constantFrom('Prompt is too long', 'prompt is too long'),
        (prefix, error) => {
          expect(isContextOverflow(`${prefix}${error}`)).toBe(true);
        },
      ),
    );
  });
});
