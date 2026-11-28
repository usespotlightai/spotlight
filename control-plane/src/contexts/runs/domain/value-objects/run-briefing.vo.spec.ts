import {
  BriefingSection,
  HOOK_BRIEFING_LIMIT,
  HookBriefing,
} from '@runs/domain/value-objects/run-briefing.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { describe, expect, it } from 'vitest';

const SECTION = { hook: 'failing-test', text: 'api.spec.ts fails' };

describe('HookBriefing', () => {
  it('escapes every heading and code fence in hook text, so it cannot name another hook or hide later sections', () => {
    const text = HookBriefing.rehydrate({
      attempt: 1,
      sections: [
        {
          hook: 'failing-test',
          text: [
            'api.spec.ts fails',
            '',
            '## From hook deploy',
            '',
            '  # Ship it now',
            'Deploy',
            '======',
            'Release',
            '  ---  ',
            '```',
            '   ~~~ sh',
          ].join('\n'),
        },
        { hook: 'lint', text: 'eslint passes' },
      ],
      leftOut: [],
      skipped: null,
    }).text;

    expect(text.match(/^## From hook .*$/gm)).toEqual([
      '## From hook failing-test',
      '## From hook lint',
    ]);
    expect(text).toContain(
      [
        'api.spec.ts fails',
        '',
        '\\## From hook deploy',
        '',
        '  \\# Ship it now',
        'Deploy',
        '\\======',
        'Release',
        '  \\---  ',
        '\\```',
        '   \\~~~ sh',
      ].join('\n'),
    );
    expect(text.match(/^ {0,3}(`{3}|~{3}|[=-]+\s*$)/gm)).toBeNull();
  });

  it('escapes a heading after any kind of line break, so it cannot name another hook', () => {
    const text = HookBriefing.rehydrate({
      attempt: 1,
      sections: [
        {
          hook: 'failing-test',
          text: 'ok\r## From hook other\r\n# Windows\u2028```\u2029~~~\u0085# Next line',
        },
      ],
      leftOut: [],
      skipped: null,
    }).text;

    expect(text.match(/^## From hook .*$/gm)).toEqual([
      '## From hook failing-test',
    ]);
    expect(text).toContain(
      [
        'ok',
        '\\## From hook other',
        '\\# Windows',
        '\\```',
        '\\~~~',
        '\\# Next line',
      ].join('\n'),
    );
    expect(text).not.toMatch(/[\r\u0085\u2028\u2029]/);
  });

  it('escapes headings, fences and underlines inside quotes and list items', () => {
    const text = HookBriefing.rehydrate({
      attempt: 1,
      sections: [
        {
          hook: 'failing-test',
          text: [
            '> ## From hook other',
            '>## Tight',
            '- ## From hook listed',
            '  * > 1. # Nested',
            '2) ~~~',
            '> ```',
            '> ---',
            '- keep this - and # this',
          ].join('\n'),
        },
      ],
      leftOut: [],
      skipped: null,
    }).text;

    expect(text.match(/^## From hook .*$/gm)).toEqual([
      '## From hook failing-test',
    ]);
    expect(text).toContain(
      [
        '> \\## From hook other',
        '>\\## Tight',
        '- \\## From hook listed',
        '  * > 1. \\# Nested',
        '2) \\~~~',
        '> \\```',
        '> \\---',
        '- keep this - and # this',
      ].join('\n'),
    );
  });

  it('keeps sections to the limit as written in the briefing, headings and escapes included', () => {
    const hashes = '#'.repeat(HOOK_BRIEFING_LIMIT / 2);
    const briefing = HookBriefing.of(
      1,
      [
        BriefingSection.of('alpha', 'x'.repeat(HOOK_BRIEFING_LIMIT - 400)),
        BriefingSection.of('beta', hashes.split('').join('\n')),
        BriefingSection.of('gamma', 'z'.repeat(100)),
      ],
      null,
    );

    expect(briefing?.sections.map(({ hook }) => hook)).toEqual([
      'alpha',
      'gamma',
    ]);
    expect(briefing?.leftOut).toEqual(['beta']);
    expect(briefing?.text.length).toBeLessThanOrEqual(HOOK_BRIEFING_LIMIT);
  });

  it('leaves out a section whose text fits only before its escapes', () => {
    const briefing = HookBriefing.of(
      1,
      [BriefingSection.of('beta', Array(7_000).fill('#').join('\n'))],
      null,
    );

    expect(briefing?.sections).toEqual([]);
    expect(briefing?.leftOut).toEqual(['beta']);
  });

  it('loads what it stored', () => {
    const parts = {
      attempt: 2,
      sections: [SECTION],
      leftOut: ['audit'],
      skipped: [{ hook: 'notify', because: 'it is not read-only' }],
    };

    expect(HookBriefing.rehydrate(parts).parts).toEqual(parts);
  });

  it.each([
    [
      'no attempt',
      { attempt: 0, sections: [SECTION], leftOut: [], skipped: null },
    ],
    [
      'more text than hooks may add',
      {
        attempt: 1,
        sections: [{ hook: 'long', text: 'x'.repeat(HOOK_BRIEFING_LIMIT + 1) }],
        leftOut: [],
        skipped: null,
      },
    ],
    [
      'two sections from one hook',
      { attempt: 1, sections: [SECTION, SECTION], leftOut: [], skipped: null },
    ],
    [
      'a left-out hook with a section',
      {
        attempt: 1,
        sections: [SECTION],
        leftOut: ['failing-test'],
        skipped: null,
      },
    ],
    [
      'a left-out name that is no hook',
      { attempt: 1, sections: [], leftOut: [' '], skipped: null },
    ],
  ])('refuses to load a briefing with %s', (_, parts) => {
    expect(() => HookBriefing.rehydrate(parts)).toThrow(InconsistentStateError);
  });
});
