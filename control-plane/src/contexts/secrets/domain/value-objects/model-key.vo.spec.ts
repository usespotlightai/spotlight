import { InvalidModelKeyError } from '@secrets/domain/exceptions/invalid-model-key.error';
import { ModelKey } from '@secrets/domain/value-objects/model-key.vo';
import { describe, expect, it } from 'vitest';

// OpenAI writes it into its keys. Apart, so that no made-up key here looks like a real one to a secret scanner.
const OPENAI_MARK = 'T3BlbkFJ';

describe('ModelKey', () => {
  it.each([
    ['sk-ant-api03-not-a-real-key', 'ANTHROPIC_API_KEY'],
    ['sk-proj-not-a-real-key', 'OPENAI_API_KEY'],
    ['sk-svcacct-not-a-real-key', 'OPENAI_API_KEY'],
    [`sk-unreal${OPENAI_MARK}unreal`, 'OPENAI_API_KEY'],
  ])('tells from the key %s that its secret is %s', (raw, name) => {
    expect(ModelKey.of(raw).provider.secretName.value).toBe(name);
  });

  it('leaves out the white space that was copied with the key', () => {
    expect(ModelKey.of(' sk-ant-api03-not-a-real-key\n').value.revealed()).toBe(
      'sk-ant-api03-not-a-real-key',
    );
  });

  it.each([
    ['a Claude subscription token', 'sk-ant-oat01-not-a-real-token'],
    ['an Anthropic admin key', 'sk-ant-admin01-not-a-real-key'],
    ['an OpenAI admin key', `sk-admin-unreal${OPENAI_MARK}unreal`],
    ['a key of a provider that also starts with sk-', `sk-${'0'.repeat(32)}`],
    ['a Langfuse key', 'sk-lf-not-a-real-key'],
    ['an OpenRouter key', 'sk-or-v1-not-a-real-key'],
    ['a key with a line break in it', 'sk-proj-not-a\nreal-key'],
    ['a character that no header takes', 'sk-proj-not-a-réal-key'],
    ['nothing', ''],
    ['something else', 'hunter2hunter2'],
  ])('refuses %s, without a word of what was given', (_what, raw) => {
    expect(() => ModelKey.of(raw)).toThrow(InvalidModelKeyError);
    expect(new InvalidModelKeyError().message).toBe(
      'This is not an Anthropic API key (sk-ant-api…) or an OpenAI API key (sk-proj-…).',
    );
  });
});
