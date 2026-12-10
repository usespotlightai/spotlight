import { PlannedChanges } from '@replays/domain/value-objects/planned-changes.vo';
import { PlannedHookDocument } from '@replays/domain/value-objects/planned-hook-document.vo';
import { InvalidIdentifierError } from '@shared-kernel/domain/exceptions/invalid-identifier.error';
import { describe, expect, it } from 'vitest';

describe('PlannedChanges', () => {
  it('keeps each key once, in order, so a retry of the same plan reads the same', () => {
    expect(
      PlannedChanges.of({
        skills: ['tdd', ' review', 'tdd'],
        secrets: ['B', 'A'],
      }).value,
    ).toEqual({
      secrets: ['A', 'B'],
      skills: ['review', 'tdd'],
      harnessProfiles: [],
      integrations: [],
      hooks: [],
      memories: [],
    });
  });

  it('is empty when the plan changes nothing else', () => {
    expect(PlannedChanges.none().isEmpty).toBe(true);
    expect(
      PlannedChanges.of({ hooks: [{ key: 'notify', lines: [], stations: [] }] })
        .isEmpty,
    ).toBe(false);
    expect(
      PlannedChanges.of({ memories: [{ files: null, removed: true }] }).isEmpty,
    ).toBe(false);
  });

  it('keeps a hook’s planned match, and refuses a hook changed twice', () => {
    expect(
      PlannedChanges.of({
        hooks: [{ key: 'notify', lines: [], stations: ['review', 'build'] }],
      }).hooks,
    ).toEqual([
      {
        key: 'notify',
        lines: [],
        stations: ['build', 'review'],
        definition: null,
        removed: false,
      },
    ]);
    expect(() =>
      PlannedChanges.of({
        hooks: [
          { key: 'notify', lines: [], stations: [] },
          { key: 'notify', lines: ['delivery'], stations: [] },
        ],
      }),
    ).toThrow('must change each hook once');
  });

  it('keeps a hook’s planned definition, and refuses one the plan both removes and defines', () => {
    const definition = { key: 'extract', on: 'run.starting', steps: [] };

    expect(
      PlannedChanges.of({
        hooks: [{ key: 'extract', lines: [], stations: [], definition }],
      }).hooks[0],
    ).toMatchObject({
      definition: PlannedHookDocument.of('extract', definition),
      removed: false,
    });
    expect(
      PlannedChanges.of({
        hooks: [{ key: 'gone', lines: [], stations: [], removed: true }],
      }).hooks[0],
    ).toMatchObject({ definition: null, removed: true });
    expect(() =>
      PlannedChanges.of({
        hooks: [
          {
            key: 'extract',
            lines: [],
            stations: [],
            definition,
            removed: true,
          },
        ],
      }),
    ).toThrow('must either remove hook extract or plan its definition');
  });

  it('refuses a hook definition that names another hook', () => {
    expect(() =>
      PlannedChanges.of({
        hooks: [
          {
            key: 'extract',
            lines: [],
            stations: [],
            definition: { key: 'notify', on: 'run.starting', steps: [] },
          },
        ],
      }),
    ).toThrow('must plan the definition of hook extract under its own key');
    expect(() =>
      PlannedChanges.of({
        hooks: [
          {
            key: 'extract',
            lines: [],
            stations: [],
            definition: { on: 'run.starting', steps: [] },
          },
        ],
      }),
    ).toThrow('must plan the definition of hook extract under its own key');
  });

  it('refuses a blank key and a secret name that is not one', () => {
    expect(() =>
      PlannedChanges.of({ hooks: [{ key: ' ', lines: [], stations: [] }] }),
    ).toThrow('must name each changed hook');
    expect(() => PlannedChanges.of({ secrets: ['lower'] })).toThrow(
      InvalidIdentifierError,
    );
  });
});
