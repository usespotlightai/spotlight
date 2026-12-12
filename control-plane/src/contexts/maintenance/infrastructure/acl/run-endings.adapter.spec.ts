import { RunEndings } from '@maintenance/infrastructure/acl/run-endings.adapter';
import { describe, expect, it } from 'vitest';

describe('RunEndings', () => {
  const endings = new RunEndings();

  it.each(['refused', 'setup', 'infrastructure', 'cancelled'] as const)(
    'leaves a run that stopped for %s out of its station’s signals',
    (stop) => {
      expect(endings.outsideCauseOf(stop)).toBe(stop);
    },
  );

  it('keeps a run that stopped in its own work, or did not stop, in its station’s signals', () => {
    expect(endings.outsideCauseOf('work')).toBeNull();
    expect(endings.outsideCauseOf(null)).toBeNull();
  });
});
