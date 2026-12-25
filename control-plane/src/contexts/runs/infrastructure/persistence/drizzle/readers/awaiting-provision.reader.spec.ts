import { AWAITING_COLUMN_NAMES } from '@runs/infrastructure/persistence/drizzle/readers/awaiting-provision.reader';
import { describe, expect, it } from 'vitest';

// The provision tick runs this read every second for every queued run. A large column here, such as the order or the turn report, multiplies the database egress.
describe('the columns the provision tick reads of a queued run', () => {
  it('stay this fixed set of small columns', () => {
    expect([...AWAITING_COLUMN_NAMES].sort()).toEqual(
      [
        'claimableFrom',
        'createdAt',
        'exclusive',
        'harness',
        'id',
        'injectsSecrets',
        'nextProvisionAttemptAt',
        'placement',
        'placementImage',
        'priority',
        'provisionAttempts',
        'queuedAt',
        'requesterId',
        'requesterKind',
        'requesterOwner',
        'requesterToken',
        'reservedFor',
        'state',
        'tags',
        'teamId',
        'usesSecrets',
        'workingCopies',
        'workingCopyStore',
        'workspaceId',
      ].sort(),
    );
  });
});
