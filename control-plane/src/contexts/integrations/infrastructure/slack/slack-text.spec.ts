import {
  mentionedIn,
  slackText,
} from '@integrations/infrastructure/slack/slack-text';
import { describe, expect, it } from 'vitest';

const NAMES = new Map([['U1', 'Juno']]);

describe('slackText', () => {
  it.each([
    ['<@U1> why?', '@Juno why?'],
    ['<@U2> why?', '<@U2> why?'],
    ['<@U2|ada> why?', '@ada why?'],
    ['in <#C1|general>', 'in #general'],
    ['<!here> look', '@here look'],
    ['<https://a.example|the log>', '[the log](https://a.example)'],
    ['<https://a.example>', 'https://a.example'],
    ['a &lt; b &amp;amp; c', 'a < b &amp; c'],
  ])('reads %s', (written, read) => {
    expect(slackText(written, NAMES)).toBe(read);
  });

  it('finds each account it mentions', () => {
    expect(mentionedIn('<@U1> and <@U2|ada>, not @U3')).toEqual(['U1', 'U2']);
  });
});
