import {
  namedConfigElementOf,
  usagePatternTypeOf,
  usagePatternTypesOf,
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

  it('is about the station when a failing or repeated call uses the skill tool of the harness', () => {
    expect(
      namedConfigElementOf(
        failing('Skill', null, 'Unknown skill: release-notes'),
      ),
    ).toEqual({ kind: 'skill', name: 'Skill' });
    expect(usagePatternTypeOf(looping('Skill', null))).toBe('station');
  });

  it('is about the station when Spotlight refuses how its own CLI is called', () => {
    for (const [command, error] of [
      ['spotlight reply', 'No review comment cN on this task'],
      ['spotlight reply', '--to is required'],
      ['spotlight handover', 'flag provided but not defined: -station'],
    ] as const) {
      const finding = failing('Bash', command, error);

      expect(namedConfigElementOf(finding)).toEqual({
        kind: 'spotlight-command',
        name: command,
      });
      expect(usagePatternTypeOf(finding)).toBe('station');
    }
  });

  it('stays about the code when Spotlight fails, or cannot be reached, on a call of its CLI', () => {
    for (const finding of [
      failing(
        'Bash',
        'spotlight reply',
        'reply to a review comment: POST …: N Bad Gateway: {"message":"…","…":"…","…":N}',
      ),
      failing(
        'Bash',
        'spotlight trace',
        'read a trace: GET …: 500 Internal Server Error: {}',
      ),
      failing(
        'Bash',
        'spotlight history',
        'reach Spotlight: Post "…": dial tcp …: connect: connection refused',
      ),
      failing(
        'Bash',
        'spotlight reply',
        'no run to reply from: spotlight runs inside a Spotlight workspace',
      ),
      failing(
        'Bash',
        'spotlight reply',
        'reply to a review comment: Post "…": dial tcp …: connect: connection refused',
      ),
      failing(
        'Bash',
        'spotlight reply',
        'reply to a review comment: Post "…": EOF',
      ),
      failing('Bash', 'spotlight trace', "not this run's token"),
    ]) {
      expect(namedConfigElementOf(finding)).toBeNull();
      expect(usagePatternTypeOf(finding)).toBe('codebase');
    }
  });

  it('reads only Spotlight’s own CLI that way, not a program or call that merely mentions it', () => {
    for (const finding of [
      failing('Bash', 'spotlightctl', 'unknown flag: --resolve'),
      failing('Bash', 'npm', 'spotlight: invalid option'),
      looping('Bash', 'spotlight reply'),
    ]) {
      expect(namedConfigElementOf(finding)).toBeNull();
      expect(usagePatternTypeOf(finding)).toBe('codebase');
    }
  });

  it('stays about the code when the evidence names no part of the station config', () => {
    for (const finding of [
      failing('Read', null, 'File does not exist.'),
      failing('Bash', 'ls', "ls: cannot access 'docs': No such file"),
      failing('Bash', 'cat .claude/skills/x/SKILL.md', 'No such file'),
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

  it('is about the station when its cause is in the station config, whatever its evidence names', () => {
    const checks = {
      detector: 'checks-after-hand-over' as const,
      subject: JSON.stringify(['acme/api', 'npm test']),
    };

    expect(
      namedConfigElementOf({
        ...checks,
        configCause: {
          kind: 'prompt',
          quote: 'Do not run the station check before you hand over.',
        },
      }),
    ).toEqual({
      kind: 'prompt',
      name: 'Do not run the station check before you hand over.',
    });
    expect(
      usagePatternTypeOf({
        ...looping('Bash', 'npm test'),
        configCause: { kind: 'hand-back', note: 'Station config: drop it.' },
      }),
    ).toBe('station');
    expect(usagePatternTypeOf({ ...checks, configCause: null })).toBe(
      'codebase',
    );
  });

  it('lets each detector of code patterns find station patterns too', () => {
    for (const detector of [
      'checks-after-hand-over',
      'failing-tool-call',
      'retry-loop',
    ] as const) {
      expect(usagePatternTypesOf(detector)).toEqual(['codebase', 'station']);
    }
    expect(usagePatternTypesOf('hand-off-bounce')).toEqual(['process']);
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

describe('a failing call that Spotlight’s own tools replace (R11-P3-22)', () => {
  it('is about the station: the station did not tell the agents to use them', () => {
    for (const [command, error, fault] of [
      [
        'gh pr create',
        'To get started with GitHub CLI, please run: gh auth login',
        'pull-request',
      ],
      [
        'gh pr list',
        'To get started with GitHub CLI, please run: gh auth login',
        'github',
      ],
    ] as const) {
      const finding = failing('Bash', command, error);

      expect(namedConfigElementOf(finding)).toEqual({
        kind: 'spotlight-tool',
        name: command,
        fault,
      });
      expect(usagePatternTypeOf(finding)).toBe('station');
    }
  });

  it('stays about the code when the call fails for its own reasons', () => {
    for (const finding of [
      failing(
        'Bash',
        'git push',
        '! [rejected] main -> main (non-fast-forward)',
      ),
      // The station has the agents push their branch themselves, so a refused push is not a call Spotlight's tools replace.
      failing(
        'Bash',
        'git push',
        'remote: error: GH006: Protected branch update failed for refs/heads/main.',
      ),
      failing(
        'Bash',
        'git push',
        'remote: Permission to acme/api.git denied to bot. fatal: unable to access: The requested URL returned error: N',
      ),
      failing(
        'Bash',
        'gh pr create',
        'HTTP N: Validation Failed (https://api.github.com/graphql)',
      ),
      failing('Bash', 'gh run view', 'run 123 not found'),
      failing(
        'Bash',
        'gh pr create',
        'a pull request for branch "fix" into branch "main" already exists',
      ),
      failing('Bash', 'gh pr create', 'No commits between main and fix'),
      failing('Bash', 'git status', 'fatal: not a git repository'),
    ]) {
      expect(usagePatternTypeOf(finding)).toBe('codebase');
    }
  });
});
