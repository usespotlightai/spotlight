import { AgentTags } from '@work/domain/services/agent-tags';
import { describe, expect, it } from 'vitest';

describe('AgentTags', () => {
  it.each([
    ['@Juno why do retries fail?', ['Juno']],
    ['<@U0APP> ask Juno why', ['Juno']],
    ['@spotlight Ask @juno, please', ['spotlight', 'juno']],
    ['(@Rowan) and @Juno, and @rowan again', ['Rowan', 'Juno']],
    ['@Zoë-2: look', ['Zoë-2']],
    ['a task Juno has', []],
    ['mail juno@example.com or see acme/@juno', []],
    ['run `@Juno` as shown', []],
    ['```\n@Juno\n``` @Rowan', ['Rowan']],
    ['> @Juno why?\nI ask @Rowan', ['Rowan']],
  ])('reads the names in %s', (said, names) => {
    expect(AgentTags.namesIn(said)).toEqual(names);
  });

  it('drops the tags of known agents at the start', () => {
    expect(
      AgentTags.withoutLeading('@Juno @Rowan: accept 2', ['Juno', 'Rowan']),
    ).toBe('accept 2');
    expect(AgentTags.withoutLeading('ask juno accept', ['Juno'])).toBe(
      'accept',
    );
    expect(AgentTags.withoutLeading('@ada accept', ['Juno'])).toBe(
      '@ada accept',
    );
  });
});
