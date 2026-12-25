import { DrizzleOutages } from '@platform/persistence/drizzle/drizzle-outages';
import { OutageError } from '@shared-kernel/application/errors/outage.error';
import { DrizzleQueryError } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

const outages = new DrizzleOutages();

describe('DrizzleOutages', () => {
  it('takes a database that shuts down, and whatever says of itself that it is an outage, for one', () => {
    const shutdown = Object.assign(new Error('terminating'), { code: '57P01' });
    const keys = new OutageError('AWS KMS gave no answer', new Error('slow'));

    expect(
      outages.isOutage(new DrizzleQueryError('select 1', [], shutdown)),
    ).toBe(true);
    expect(outages.isOutage(keys)).toBe(true);
    expect(
      outages.isOutage(Object.assign(new Error('no save'), { cause: keys })),
    ).toBe(true);
  });

  it('leaves any other failure to the work that met it', () => {
    expect(outages.isOutage(new Error('does not decrypt'))).toBe(false);
    expect(outages.isOutage(null)).toBe(false);
  });
});
