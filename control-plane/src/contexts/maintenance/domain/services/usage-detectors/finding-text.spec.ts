import {
  counted,
  cut,
  plural,
  sentence,
} from '@maintenance/domain/services/usage-detectors/finding-text';
import { describe, expect, it } from 'vitest';

describe('a count in the text of maintenance', () => {
  it('names one thing in the singular', () => {
    expect(counted(1, 'task', 'tasks')).toBe('1 task');
  });

  it('names none or several things in the plural', () => {
    expect([counted(0, 'run', 'runs'), counted(3, 'run', 'runs')]).toEqual([
      '0 runs',
      '3 runs',
    ]);
  });

  it('gives the word that agrees with a count', () => {
    expect([
      plural(1, 'was', 'were'),
      plural(0, 'was', 'were'),
      plural(2, 'was', 'were'),
    ]).toEqual(['was', 'were', 'were']);
  });
});

describe('finding text', () => {
  it('keeps a text that fits', () => {
    expect(cut('npm test', 20)).toBe('npm test');
  });

  it('cuts a long text to the most characters, marked with an ellipsis', () => {
    const shown = cut('a'.repeat(30), 10);

    expect(shown).toBe(`${'a'.repeat(8)} …`);
    expect(shown).toHaveLength(10);
  });

  it('drops the punctuation and space a cut leaves before the mark', () => {
    expect(cut('for active or past windows, and more', 30)).toBe(
      'for active or past windows …',
    );
  });

  it('keeps a cut part that is all punctuation, rather than show the mark alone', () => {
    expect(cut('.'.repeat(30), 10)).toBe(`${'.'.repeat(8)} …`);
  });

  it('ends a sentence with a full stop', () => {
    expect(sentence('Make the agents pass npm test')).toBe(
      'Make the agents pass npm test.',
    );
  });

  it('adds no full stop after the mark of a cut text, or after an end already there', () => {
    expect(sentence('for active or past windows …')).toBe(
      'for active or past windows …',
    );
    expect(sentence('It failed.')).toBe('It failed.');
    expect(sentence('Why?')).toBe('Why?');
  });
});
