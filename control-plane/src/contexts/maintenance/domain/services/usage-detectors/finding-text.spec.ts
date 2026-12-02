import { counted } from '@maintenance/domain/services/usage-detectors/finding-text';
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
});
