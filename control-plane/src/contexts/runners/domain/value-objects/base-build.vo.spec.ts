import { InvalidBaseBuildError } from '@runners/domain/exceptions/invalid-base-build.error';
import {
  BaseBuild,
  BaseBuildReport,
  BaseTimings,
} from '@runners/domain/value-objects/base-build.vo';
import { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import {
  SnapshotName,
  WorkingCopyStoreName,
} from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { describe, expect, it } from 'vitest';

const POOL = CredentialSource.ofId(PoolId.of('pool_1'));

const STORE = WorkingCopyStoreName.of('s3://team-a');

describe('BaseBuild', () => {
  it('builds a name in a store only while it is building', () => {
    const build = BaseBuild.order({
      name: SnapshotName.of('base-v1'),
      from: null,
      store: STORE,
      requester: POOL,
    });

    expect(build.builds(SnapshotName.of('base-v1'), STORE)).toBe(true);
    expect(
      build.builds(
        SnapshotName.of('base-v1'),
        WorkingCopyStoreName.of('s3://b'),
      ),
    ).toBe(false);
    expect(
      build
        .ended(BaseBuildReport.built(BaseTimings.none()), new Date())
        .builds(SnapshotName.of('base-v1'), STORE),
    ).toBe(false);
  });
});

describe('a base build that ends', () => {
  const at = new Date('2026-12-09T10:00:00.000Z');
  const minutes = (count: number): Date =>
    new Date(at.getTime() + count * 60_000);
  const build = BaseBuild.order({
    name: SnapshotName.of('base-v1'),
    from: null,
    store: STORE,
    requester: POOL,
  });

  it('holds its name in its store only once built', () => {
    const name = SnapshotName.of('base-v1');

    expect(build.holds(name, STORE)).toBe(false);
    expect(
      build
        .ended(BaseBuildReport.built(BaseTimings.none()), at)
        .holds(name, STORE),
    ).toBe(true);
    expect(
      build
        .ended(BaseBuildReport.built(BaseTimings.none()), at)
        .holds(name, WorkingCopyStoreName.of('s3://b')),
    ).toBe(false);
    expect(
      build
        .ended(BaseBuildReport.failed('setup failed', BaseTimings.none()), at)
        .holds(name, STORE),
    ).toBe(false);
  });

  it('fails when no host takes it within 15 minutes of the order', () => {
    expect(build.unclaimedAt(at, minutes(14), '').isBuilding).toBe(true);

    const failed = build.unclaimedAt(at, minutes(15), '');

    expect(failed.error).toBe(
      'No host of the pool or trust took the build within 15 minutes. It needs an online host with a free slot.',
    );
    expect(failed.endedAt).toEqual(minutes(15));
  });

  it('fails when no host reports it within 2 hours of taking it', () => {
    expect(build.unreportedAt(at, minutes(119)).isBuilding).toBe(true);
    expect(build.unreportedAt(at, minutes(120)).error).toBe(
      'No host reported the build within 2 hours of taking it.',
    );
  });
});

describe('BaseBuildReport', () => {
  it('needs an error to fail', () => {
    expect(() => BaseBuildReport.failed('  ', BaseTimings.none())).toThrow(
      InvalidBaseBuildError,
    );
  });

  it('cuts a long error to 2000 characters, marked with an ellipsis', () => {
    const cut = BaseBuildReport.failed(
      'x'.repeat(2500),
      BaseTimings.none(),
    ).error;

    expect(cut).toHaveLength(2000);
    expect(cut?.endsWith('x …')).toBe(true);
    expect(
      BaseBuildReport.failed('x'.repeat(2000), BaseTimings.none()).error,
    ).toBe('x'.repeat(2000));
  });

  it('keeps no error when built', () => {
    expect(
      BaseBuildReport.of({
        outcome: 'built',
        error: 'ignored',
        timings: BaseTimings.none(),
      }).error,
    ).toBeNull();
  });
});

describe('BaseTimings', () => {
  it('takes whole milliseconds, zero or more, and leaves steps that did not run empty', () => {
    expect(BaseTimings.of({ open: 0, warm: 5 }).toParts()).toEqual({
      open: 0,
      warm: 5,
      snapshot: null,
      close: null,
    });
    expect(() => BaseTimings.of({ open: -1 })).toThrow(InvalidBaseBuildError);
    expect(() => BaseTimings.of({ snapshot: 1.5 })).toThrow(
      InvalidBaseBuildError,
    );
  });
});
