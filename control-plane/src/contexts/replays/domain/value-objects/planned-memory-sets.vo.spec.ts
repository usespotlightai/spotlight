import { InvalidCandidateError } from '@replays/domain/exceptions/invalid-candidate.error';
import { PlannedMemorySets } from '@replays/domain/value-objects/planned-memory-sets.vo';
import { firstOf } from '@shared-kernel/domain/item-at';
import { describe, expect, it } from 'vitest';

const RETRIES = { 'upload-retries': 'Uploads retry in the request.\n' };

describe('PlannedMemorySets', () => {
  it('keeps each scope in order, the team’s first and removals before plans', () => {
    expect(
      PlannedMemorySets.of([
        { line: 'delivery', station: 'build', files: RETRIES },
        { line: 'delivery', files: RETRIES },
        { files: null, removed: true },
      ]).value,
    ).toEqual([
      { line: null, station: null, files: null },
      { line: 'delivery', station: null, files: RETRIES },
      { line: 'delivery', station: 'build', files: RETRIES },
    ]);
  });

  it('refuses a scope changed twice', () => {
    expect(() =>
      PlannedMemorySets.of([
        { line: 'delivery', files: RETRIES },
        { line: 'delivery', files: null, removed: true },
      ]),
    ).toThrow(new InvalidCandidateError('must change each memory set once'));
  });

  it('refuses files on a removed set, and a set that is neither removed nor planned', () => {
    expect(() =>
      PlannedMemorySets.of([{ files: RETRIES, removed: true }]),
    ).toThrow(InvalidCandidateError);
    expect(() => PlannedMemorySets.of([{ files: null }])).toThrow(
      InvalidCandidateError,
    );
  });

  it('refuses a station without its line, and a file name a memory set would not take', () => {
    expect(() =>
      PlannedMemorySets.of([{ station: 'build', files: RETRIES }]),
    ).toThrow(InvalidCandidateError);
    expect(() =>
      PlannedMemorySets.of([{ files: { 'Upload Retries': 'x' } }]),
    ).toThrow(InvalidCandidateError);
  });

  it('names a removed scope as one with no memories, and a planned scope by its files', () => {
    const sets = PlannedMemorySets.of([
      { line: 'delivery', files: null, removed: true },
    ]);

    expect(sets.isEmpty).toBe(false);
    expect(PlannedMemorySets.none().isEmpty).toBe(true);
    expect(firstOf(sets.value)).toEqual({
      line: 'delivery',
      station: null,
      files: null,
    });
  });
});
