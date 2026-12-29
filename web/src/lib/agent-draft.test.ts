import { describe, expect, it } from 'vitest';

import { AGENT_COLORS, AGENT_SHAPES } from '@/lib/agent-avatar';
import {
  nameReserved,
  nameTaken,
  newAgentDraft,
  sanitizeAgentName,
} from '@/lib/agent-draft';

describe('sanitizeAgentName', () => {
  it('keeps one word that people can tag', () => {
    expect(sanitizeAgentName('@Ada Love!')).toBe('AdaLove');
    expect(sanitizeAgentName('Zoë-2')).toBe('Zoë-2');
  });

  it('starts with a letter', () => {
    expect(sanitizeAgentName('-2Juno')).toBe('Juno');
  });
});

describe('nameReserved', () => {
  it('refuses the words that mean something in a tag', () => {
    expect(nameReserved('Everyone')).toBe(true);
    expect(nameReserved('Juno')).toBe(false);
  });
});

describe('nameTaken', () => {
  it('ignores upper and lower case', () => {
    expect(nameTaken('juno', ['Juno'])).toBe(true);
    expect(nameTaken('Nova', ['Juno'])).toBe(false);
  });
});

describe('newAgentDraft', () => {
  it('starts with a look that no other agent has', () => {
    const first = newAgentDraft([]).look;
    const second = newAgentDraft([first]).look;

    expect(second.shape).not.toBe(first.shape);
    expect(second.color).not.toBe(first.color);
  });

  it('starts over once every look is used', () => {
    const used = AGENT_COLORS.map((color, at) => ({
      color,
      shape: AGENT_SHAPES[at % AGENT_SHAPES.length],
    }));

    expect(newAgentDraft(used).look).toEqual(newAgentDraft([]).look);
  });
});
