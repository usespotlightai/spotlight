import { unsearchableChanges } from '@replays/domain/services/searchable-changes';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import {
  SEARCHABLE_FIELDS,
  type SearchableField,
} from '@shared-kernel/domain/value-objects/searchable-field';
import { describe, expect, it } from 'vitest';

const SEED = {
  key: 'build',
  name: 'Build',
  kind: 'work',
  prompt: 'Build it.',
  harness: 'claude-code',
  model: 'sonnet',
  effort: 'medium',
  skills: [{ key: 'tests' }],
  tools: ['github'],
  decisions: false,
  memories: true,
  alerts: [{ when: 'failed', notify: 'slack' }],
  passesTo: ['ship'],
  ends: false,
  judge: { claims: ['It builds.'], passThreshold: 1 },
  check: 'npm test',
};

const changed = (
  part: Record<string, unknown>,
  keep: readonly SearchableField[] = [],
) =>
  unsearchableChanges(
    StationBlock.of(SEED),
    StationBlock.of({ ...SEED, ...part }),
    keep,
  );

describe('unsearchableChanges', () => {
  it('lets a search change any searchable field', () => {
    expect(
      changed({
        prompt: 'Build it, briefly.',
        harness: 'codex',
        model: 'gpt',
        effort: 'high',
        profile: { key: 'fast' },
        skills: [],
        tools: ['github', 'linear'],
        decisions: true,
        memories: false,
        description: 'Builds.',
      }),
    ).toEqual([]);
    expect(SEARCHABLE_FIELDS).toHaveLength(10);
  });

  it.each([
    ['name', 'Make'],
    ['kind', 'review'],
    ['alerts', []],
    ['passesTo', ['completed']],
    ['ends', true],
    ['judge', { claims: ['It builds.', 'It ships.'], passThreshold: 1 }],
    ['check', 'npm run lint'],
    ['runners', { pool: 'gpu' }],
  ])('rejects a change to %s, naming its path', (field, value) => {
    const problems = changed({ [field]: value });

    expect(problems).toHaveLength(1);
    expect(problems[0]?.field.segments).toEqual(['station', field]);
    expect(problems[0]?.reason).toContain(field);
  });

  it('rejects taking away a field the live config has', () => {
    const { judge: _, ...withoutJudge } = SEED;

    expect(
      unsearchableChanges(
        StationBlock.of(SEED),
        StationBlock.of(withoutJudge),
        [],
      ).map((each) => each.field.segments),
    ).toEqual([['station', 'judge']]);
  });

  it('ignores the order of keys, never of lists', () => {
    expect(
      changed({
        judge: { passThreshold: 1, claims: ['It builds.'] },
      }),
    ).toEqual([]);
    expect(changed({ passesTo: ['ship', 'completed'] })).toHaveLength(1);
  });

  it('takes a field whose accents are only written the other way for unchanged, but not one with another accent', () => {
    const judgedBy = (claim: string) =>
      StationBlock.of({ ...SEED, judge: { claims: [claim] } });
    const fieldsOf = (was: string, now: string) =>
      unsearchableChanges(judgedBy(was), judgedBy(now), []).length;

    expect(fieldsOf('Sch\u00f6n.', 'Scho\u0308n.')).toBe(0);
    expect(fieldsOf('Scho\u0308n.', 'Sch\u00f6n.')).toBe(0);
    expect(fieldsOf('Sch\u00f6n.', 'Scho\u0302n.')).toBe(1);
  });

  it('names every unsearchable change at once', () => {
    expect(
      changed({ name: 'Make', ends: true, prompt: 'Go' }).map((each) =>
        each.field.segments.join('.'),
      ),
    ).toEqual(['station.ends', 'station.name']);
  });

  it('rejects a change to a field the search keeps, saying so, and takes the rest', () => {
    const problems = changed({ model: 'opus', prompt: 'Go' }, [
      'harness',
      'model',
    ]);

    expect(problems.map((each) => each.field.segments)).toEqual([
      ['station', 'model'],
    ]);
    expect(problems[0]?.reason).toBe(
      'This search keeps the station’s model, as its search settings say. It may change only the station’s prompt, effort, profile, skills, tools, decisions, memories, description; keep model as the search’s starting config has it',
    );
  });
});
