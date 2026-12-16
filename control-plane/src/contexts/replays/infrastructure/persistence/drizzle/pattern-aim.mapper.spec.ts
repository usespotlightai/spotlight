import {
  aimOf,
  storedAim,
} from '@replays/infrastructure/persistence/drizzle/pattern-aim.mapper';
import type { StoredPatternAim } from '@replays/infrastructure/persistence/drizzle/schemas/replays.schema';
import { describe, expect, it } from 'vitest';

const STORED: StoredPatternAim = {
  code: 'unused-skill',
  shows: 'Implementation had the tool checks on 37 runs in a row',
  gate: 'no',
  tasks: ['task_1'],
  runs: [{ runId: 'run_1', taskId: 'task_1' }],
  reproduction: null,
  proof: 'canary',
};

describe('a stored pattern aim (R11-P3-25)', () => {
  it('keeps the skills and tools its pattern proved unused, each with its part', () => {
    const unused = [
      { part: 'tool' as const, name: 'checks' },
      { part: 'skill' as const, name: 'checks' },
    ];

    expect(aimOf({ ...STORED, unused })?.unused).toEqual(unused);
    expect(storedAim(aimOf({ ...STORED, unused }))?.unused).toEqual(unused);
  });

  it('reads the skill names of an aim written by code from before the fix during its deploy', () => {
    expect(
      aimOf({ ...STORED, unusedSkills: ['deploy-runbook'] })?.unused,
    ).toEqual([{ part: 'skill', name: 'deploy-runbook' }]);
    expect(aimOf(STORED)?.unused).toEqual([]);
  });
});

describe('a stored pattern aim’s claim marks (R11-P1-78)', () => {
  const CLAIMED: StoredPatternAim = {
    ...STORED,
    gate: 'conditional',
    proof: 'replay',
    claim: 'The run does the work without the mistake people corrected.',
  };

  it('reads an aim kept before the cut as marking its claim twice, so its search reads every run on both marks', () => {
    expect(aimOf(CLAIMED)?.claimMarksPerRun).toBe(2);
  });

  it('keeps a new aim’s single mark', () => {
    const stored = storedAim(aimOf({ ...CLAIMED, claimMarks: 1 }));

    expect(stored?.claimMarks).toBe(1);
    expect(aimOf(stored)?.claimMarksPerRun).toBe(1);
  });
});
