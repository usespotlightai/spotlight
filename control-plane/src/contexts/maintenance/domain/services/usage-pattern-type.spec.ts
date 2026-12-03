import {
  namedConfigElementOf,
  usagePatternTypeOf,
} from '@maintenance/domain/services/usage-pattern-type';
import { describe, expect, it } from 'vitest';

const failing = (tool: string, command: string | null, error: string) => ({
  detector: 'failing-tool-call' as const,
  subject: JSON.stringify([tool, command, error]),
});

const looping = (tool: string, command: string | null) => ({
  detector: 'retry-loop' as const,
  subject: JSON.stringify([tool, command]),
});

describe('the type of a usage pattern', () => {
  it('is about the station when a failing call names a tool the harness does not provide', () => {
    const missing = failing(
      'bash',
      null,
      '<tool_use_error>Error: No such tool available: bash. Tool names are case-sensitive: call Bash instead.<…>',
    );

    expect(namedConfigElementOf(missing)).toEqual({
      kind: 'tool',
      name: 'bash',
    });
    expect(usagePatternTypeOf(missing)).toBe('station');
  });

  it('is about the station when a failing or repeated call is a skill of the station config', () => {
    expect(
      namedConfigElementOf(
        failing('Skill', null, 'Unknown skill: release-notes'),
      ),
    ).toEqual({ kind: 'skill', name: 'Skill' });
    expect(
      namedConfigElementOf(
        failing(
          'Bash',
          'bash .claude/skills/our-migrations/check.sh',
          'exit status 1',
        ),
      ),
    ).toEqual({ kind: 'skill', name: 'our-migrations' });
    expect(usagePatternTypeOf(looping('Skill', null))).toBe('station');
  });

  it('stays about the code when the evidence names no part of the station config', () => {
    for (const finding of [
      failing('Read', null, 'File does not exist.'),
      failing('Bash', 'ls', "ls: cannot access 'docs': No such file"),
      looping('Bash', 'bash'),
      {
        detector: 'checks-after-hand-over' as const,
        subject: JSON.stringify(['acme/api', 'npm test']),
      },
    ]) {
      expect(namedConfigElementOf(finding)).toBeNull();
      expect(usagePatternTypeOf(finding)).toBe('codebase');
    }
  });

  it('keeps the type its detector finds for the other detectors', () => {
    expect(
      usagePatternTypeOf({ detector: 'cost-outlier', subject: null }),
    ).toBe('station');
    expect(
      usagePatternTypeOf({ detector: 'hand-off-bounce', subject: 'st_1' }),
    ).toBe('process');
    expect(
      usagePatternTypeOf({ detector: 'ineffective-memory', subject: 'm_1' }),
    ).toBe('memory');
  });

  it('names nothing for a subject it cannot read', () => {
    expect(
      namedConfigElementOf({ detector: 'failing-tool-call', subject: 'bash' }),
    ).toBeNull();
  });
});
