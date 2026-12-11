import { InvalidBaseBuildError } from '@runners/domain/exceptions/invalid-base-build.error';
import {
  BASE_NAME_REUSE_MS,
  BaseBuild,
  BaseBuildReport,
  BaseTimings,
} from '@runners/domain/value-objects/base-build.vo';
import { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import {
  SnapshotName,
  WorkingCopyStoreName,
} from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { describe, expect, it } from 'vitest';

const POOL = CredentialSource.ofId(PoolId.of('pool_1'));

const STORE = WorkingCopyStoreName.of('s3://team-a');

const AT = new Date('2026-12-09T10:00:00.000Z');

const minutes = (count: number): Date =>
  new Date(AT.getTime() + count * 60_000);

const NAME = SnapshotName.of('base-v1');

const WIDGETS = Repository.of('acme/widgets');

const ordered = (
  input: { name?: string; from?: string | null } = {},
): BaseBuild =>
  BaseBuild.order({
    name: SnapshotName.of(input.name ?? 'base-v1'),
    from:
      input.from === undefined || input.from === null
        ? null
        : SnapshotName.of(input.from),
    store: STORE,
    requester: POOL,
    repositories: [WIDGETS],
    at: AT,
  });

const stored = (
  over: Partial<Parameters<typeof BaseBuild.rehydrate>[0]> = {},
): BaseBuild =>
  BaseBuild.rehydrate({
    name: NAME,
    from: null,
    store: STORE,
    requester: POOL,
    repositories: [WIDGETS],
    state: 'building',
    error: null,
    timings: BaseTimings.none(),
    orderedAt: AT,
    claimedAt: null,
    endedAt: null,
    ...over,
  });

describe('BaseBuild', () => {
  it('builds a name in a store only while it is building', () => {
    const build = ordered();

    expect(build.builds(NAME, STORE)).toBe(true);
    expect(build.builds(NAME, WorkingCopyStoreName.of('s3://b'))).toBe(false);
    expect(
      build
        .ended(BaseBuildReport.built(BaseTimings.none()), minutes(1))
        .builds(NAME, STORE),
    ).toBe(false);
  });

  it('refuses a name of an archive, and a base that starts from itself', () => {
    expect(() => ordered({ name: 'spotlight-base' })).toThrow(
      new InvalidBaseBuildError(
        'Base spotlight-base starts with spotlight-, which names archives. Choose another name.',
      ),
    );
    expect(() => ordered({ from: 'base-v1' })).toThrow(
      new InvalidBaseBuildError(
        'Base base-v1 cannot start from itself. Give the new base another name.',
      ),
    );
    expect(ordered({ from: 'spotlight-old' }).from?.value).toBe(
      'spotlight-old',
    );
  });

  it('refuses two repositories with the same name, whatever their owner or case', () => {
    expect(() =>
      BaseBuild.order({
        name: NAME,
        from: null,
        store: STORE,
        requester: POOL,
        repositories: [WIDGETS, Repository.of('Fork/Widgets')],
        at: AT,
      }),
    ).toThrow(InvalidBaseBuildError);
    expect(() =>
      stored({ repositories: [WIDGETS, Repository.of('fork/WIDGETS')] }),
    ).toThrow(InconsistentStateError);
    expect(() => stored({ repositories: [] })).toThrow(InconsistentStateError);
  });

  it('keeps the time it was ordered, and the time a host took it', () => {
    const build = ordered();

    expect(build.orderedAt).toEqual(AT);
    expect(build.claimedAt).toBeNull();
    expect(build.claimed(minutes(3)).claimedAt).toEqual(minutes(3));
    expect(() => build.claimed(minutes(3)).claimed(minutes(4))).toThrow(
      InconsistentStateError,
    );
    expect(() =>
      build
        .ended(BaseBuildReport.built(BaseTimings.none()), minutes(1))
        .claimed(minutes(2)),
    ).toThrow(InconsistentStateError);
  });
});

describe('a base build that ends', () => {
  const build = ordered();

  it('holds its name in its store for 24 hours once built', () => {
    const built = build.ended(
      BaseBuildReport.built(BaseTimings.none()),
      minutes(10),
    );

    expect(build.holdsNameAt(NAME, STORE, minutes(11))).toBe(false);
    expect(built.holdsNameAt(NAME, STORE, minutes(11))).toBe(true);
    expect(
      built.holdsNameAt(NAME, WorkingCopyStoreName.of('s3://b'), minutes(11)),
    ).toBe(false);
    expect(
      built.holdsNameAt(
        NAME,
        STORE,
        new Date(minutes(10).getTime() + BASE_NAME_REUSE_MS - 1),
      ),
    ).toBe(true);
    expect(
      built.holdsNameAt(
        NAME,
        STORE,
        new Date(minutes(10).getTime() + BASE_NAME_REUSE_MS),
      ),
    ).toBe(false);
    expect(
      build
        .ended(
          BaseBuildReport.failed('setup failed', BaseTimings.none()),
          minutes(10),
        )
        .holdsNameAt(NAME, STORE, minutes(11)),
    ).toBe(false);
  });

  it('says from when a built name is still held', () => {
    expect(BaseBuild.builtNamesHeldAfter(minutes(0))).toEqual(
      new Date(AT.getTime() - BASE_NAME_REUSE_MS),
    );
  });

  it('fails when no host takes it within 15 minutes of the order', () => {
    expect(build.at(minutes(14), '').isBuilding).toBe(true);

    const failed = build.at(minutes(15), '');

    expect(failed.error).toBe(
      'No host of the pool or trust took the build within 15 minutes. It needs an online host with a free slot.',
    );
    expect(failed.endedAt).toEqual(minutes(15));
  });

  it('fails when no host reports it within 2 hours of taking it, counted from the take', () => {
    const taken = build.claimed(minutes(10));

    expect(taken.at(minutes(129), '').isBuilding).toBe(true);
    expect(taken.at(minutes(130), '').error).toBe(
      'No host reported the build within 2 hours of taking it.',
    );
    expect(taken.at(minutes(130), '').endedAt).toEqual(minutes(130));
  });

  it('keeps an ended build as it ended', () => {
    const built = build.ended(
      BaseBuildReport.built(BaseTimings.none()),
      minutes(1),
    );

    expect(built.at(minutes(500), '')).toBe(built);
  });
});

describe('a stored base build', () => {
  it('rehydrates a consistent record', () => {
    const built = stored({
      state: 'built',
      claimedAt: minutes(1),
      endedAt: minutes(30),
      timings: BaseTimings.rehydrate({
        open: 1,
        warm: 2,
        snapshot: 3,
        close: 4,
      }),
    });

    expect(built.state).toBe('built');
    expect(built.claimedAt).toEqual(minutes(1));
  });

  it('refuses an end time while building, or none once ended', () => {
    expect(() => stored({ endedAt: minutes(1) })).toThrow(
      InconsistentStateError,
    );
    expect(() => stored({ state: 'built' })).toThrow(InconsistentStateError);
  });

  it('refuses an error that does not match its state', () => {
    expect(() =>
      stored({ state: 'failed', endedAt: minutes(1), error: null }),
    ).toThrow(InconsistentStateError);
    expect(() =>
      stored({ state: 'built', endedAt: minutes(1), error: 'boom' }),
    ).toThrow(InconsistentStateError);
    expect(() =>
      stored({ state: 'failed', endedAt: minutes(1), error: 'x'.repeat(2001) }),
    ).toThrow(InconsistentStateError);
  });

  it('refuses a name of an archive, or a base that starts from itself', () => {
    expect(() => stored({ name: SnapshotName.of('spotlight-x') })).toThrow(
      InconsistentStateError,
    );
    expect(() => stored({ from: NAME })).toThrow(InconsistentStateError);
  });

  it('refuses a take or an end before the order, and a time that is not a date', () => {
    expect(() => stored({ claimedAt: minutes(-1) })).toThrow(
      InconsistentStateError,
    );
    expect(() =>
      stored({ state: 'built', endedAt: minutes(-1), claimedAt: null }),
    ).toThrow(InconsistentStateError);
    expect(() => stored({ orderedAt: new Date('not a date') })).toThrow(
      InconsistentStateError,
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

  it('refuses an error sent with built', () => {
    expect(() =>
      BaseBuildReport.of({
        outcome: 'built',
        error: 'ignored',
        timings: BaseTimings.none(),
      }),
    ).toThrow(InvalidBaseBuildError);
    expect(
      BaseBuildReport.of({
        outcome: 'built',
        error: null,
        timings: BaseTimings.none(),
      }).outcome,
    ).toBe('built');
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

  it('calls a stored time that is not whole milliseconds inconsistent', () => {
    expect(() =>
      BaseTimings.rehydrate({
        open: -1,
        warm: null,
        snapshot: null,
        close: null,
      }),
    ).toThrow(InconsistentStateError);
  });
});
