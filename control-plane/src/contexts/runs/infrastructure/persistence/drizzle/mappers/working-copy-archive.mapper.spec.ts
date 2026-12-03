import { toArchive } from '@runs/infrastructure/persistence/drizzle/mappers/working-copy-archive.mapper';
import type { workingCopyArchive } from '@runs/infrastructure/persistence/drizzle/schemas/working-copy-archive.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { describe, expect, it } from 'vitest';

type Row = typeof workingCopyArchive.$inferSelect;

const GRANTED_AT = new Date('2026-01-01T00:00:00.000Z');

const COMPLETED_AT = new Date('2026-01-01T00:05:00.000Z');

const aRow = (over: Partial<Row> = {}): Row => ({
  id: 'archive_1',
  workspaceId: 'ws_1',
  workingCopyKey: 'requester/subject-task_1',
  grantedToRunId: 'run_1',
  grantedToSandboxId: null,
  size: 1_024,
  sha256: 'a'.repeat(64),
  snapshotStore: null,
  snapshotBase: null,
  grantedAt: GRANTED_AT,
  completedAt: null,
  version: 0,
  ...over,
});

describe('toArchive', () => {
  it('reads a granted archive that is not completed yet', () => {
    const read = toArchive(aRow());

    expect(read.status).toBe('granted');
    expect(read.completedAt).toBeNull();
    expect(read.isDiscarded).toBe(false);
  });

  it('reads a completed archive with the time it was completed', () => {
    const read = toArchive(aRow({ completedAt: COMPLETED_AT }));

    expect(read.status).toBe('completed');
    expect(read.completedAt).toEqual(COMPLETED_AT);
  });

  it('reads no archive completed before it was granted', () => {
    expect(() =>
      toArchive(aRow({ completedAt: new Date(GRANTED_AT.getTime() - 1) })),
    ).toThrow(InconsistentStateError);
  });
});
