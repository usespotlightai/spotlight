import { ConfigPath } from '@replays/domain/value-objects/config-path.vo';
import { ConfigPullRequestReason } from '@replays/domain/value-objects/config-pull-request-reason.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import {
  configPullRequestStageOf,
  type StoredConfigPullRequestStage,
} from '@replays/infrastructure/persistence/drizzle/mappers/config-pull-request-stage.mapper';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-01-01T00:00:00Z');

const SOURCE = {
  repository: Repository.of('acme/platform'),
  path: ConfigPath.of('teams/core/delivery.tf'),
};

const ON_HOST = {
  ...SOURCE,
  url: PullRequestUrl.of('https://github.com/acme/platform/pull/7'),
  number: 7,
  hostId: 707,
  basedOn: StationFingerprint.of('d'.repeat(64)),
  proposing: StationFingerprint.of('e'.repeat(64)),
  checkedAt: AT,
  reopenedAt: null,
};

const REASON = ConfigPullRequestReason.of({
  code: 'github-error',
  message: 'GitHub refused.',
});

const NOTHING = {
  repository: null,
  path: null,
  url: null,
  number: null,
  hostId: null,
  basedOn: null,
  proposing: null,
  checkedAt: null,
  reopenedAt: null,
  closedBecause: null,
  closeFailure: null,
  movedFields: null,
  reason: null,
  dueAt: null,
  blockedSince: null,
  mergedAt: null,
  appliedAt: null,
  revert: null,
};

const opening: StoredConfigPullRequestStage = {
  ...NOTHING,
  ...SOURCE,
  state: 'opening',
  dueAt: AT,
};

const opened: StoredConfigPullRequestStage = {
  ...NOTHING,
  ...ON_HOST,
  state: 'opened',
};

const refusal = (problem: string) =>
  new InconsistentStateError('config pull request', problem);

describe('configPullRequestStageOf', () => {
  it('loads each state with the facts it holds', () => {
    expect(configPullRequestStageOf(opening)).toEqual({
      kind: 'opening',
      ...SOURCE,
      dueAt: AT,
    });
    expect(configPullRequestStageOf(opened)).toEqual({
      kind: 'opened',
      ...ON_HOST,
    });
    expect(
      configPullRequestStageOf({ ...opened, reopenedAt: AT }),
    ).toMatchObject({ kind: 'opened', reopenedAt: AT });
    expect(() =>
      configPullRequestStageOf({ ...opening, reopenedAt: AT }),
    ).toThrow(InconsistentStateError);
    expect(
      configPullRequestStageOf({
        ...opened,
        state: 'closing',
        closedBecause: 'stale',
        dueAt: AT,
      }),
    ).toEqual({
      kind: 'closing',
      ...ON_HOST,
      dueAt: AT,
      closingBecause: 'stale',
      movedFields: null,
    });
    expect(
      configPullRequestStageOf({
        ...opened,
        state: 'closing',
        closedBecause: 'stale',
        movedFields: ['tools'],
        dueAt: AT,
      }),
    ).toMatchObject({ kind: 'closing', movedFields: ['tools'] });
    expect(
      configPullRequestStageOf({
        ...opened,
        state: 'closing',
        closedBecause: 'canary-failed',
        dueAt: AT,
      }),
    ).toMatchObject({ kind: 'closing', closingBecause: 'canary-failed' });
    expect(
      configPullRequestStageOf({
        ...opened,
        state: 'closed',
        closedBecause: 'canary-failed',
      }),
    ).toMatchObject({ kind: 'closed', closedBecause: 'canary-failed' });
    expect(() =>
      configPullRequestStageOf({
        ...opened,
        state: 'closing',
        closedBecause: 'by-person',
        dueAt: AT,
      }),
    ).toThrow(InconsistentStateError);
    expect(
      configPullRequestStageOf({ ...opened, state: 'merged', mergedAt: AT }),
    ).toEqual({
      kind: 'merged',
      ...ON_HOST,
      mergedAt: AT,
      appliedAt: null,
      revert: null,
    });
    expect(
      configPullRequestStageOf({
        ...opened,
        state: 'closed',
        closedBecause: 'stale',
        closeFailure: REASON,
      }),
    ).toEqual({
      kind: 'closed',
      ...ON_HOST,
      closedBecause: 'stale',
      closeFailure: REASON,
      movedFields: null,
    });
    expect(
      configPullRequestStageOf({
        ...opened,
        state: 'closed',
        closedBecause: 'by-person',
      }),
    ).toEqual({
      kind: 'closed',
      ...ON_HOST,
      closedBecause: 'by-person',
      closeFailure: null,
      movedFields: null,
    });
    expect(
      configPullRequestStageOf({ ...NOTHING, state: 'failed', reason: REASON }),
    ).toEqual({ kind: 'failed', source: null, reason: REASON });
    expect(
      configPullRequestStageOf({
        ...NOTHING,
        ...SOURCE,
        state: 'failed',
        reason: REASON,
      }),
    ).toEqual({ kind: 'failed', source: SOURCE, reason: REASON });
  });

  it('refuses a failed pull request that knows only one of its repository and file', () => {
    const problem = refusal(
      'knows both the repository and the file it opens against, or neither',
    );
    const failed = { ...NOTHING, state: 'failed' as const, reason: REASON };

    expect(() =>
      configPullRequestStageOf({ ...failed, repository: SOURCE.repository }),
    ).toThrow(problem);
    expect(() =>
      configPullRequestStageOf({ ...failed, path: SOURCE.path }),
    ).toThrow(problem);
  });

  it('refuses host facts outside the states on the code host', () => {
    const problem = refusal(
      'has a pull request link, number, code host id, fingerprints and check time when, and only when, it opened',
    );

    expect(() => configPullRequestStageOf({ ...opening, number: 7 })).toThrow(
      problem,
    );
    expect(() =>
      configPullRequestStageOf({ ...opened, checkedAt: null }),
    ).toThrow(problem);
  });

  it('refuses a close failure unless it closed as stale', () => {
    const problem = refusal(
      'records a close failure only once it closed as stale',
    );

    expect(() =>
      configPullRequestStageOf({
        ...opened,
        state: 'closed',
        closedBecause: 'by-person',
        closeFailure: REASON,
      }),
    ).toThrow(problem);
    expect(() =>
      configPullRequestStageOf({ ...opened, closeFailure: REASON }),
    ).toThrow(problem);
  });

  it('refuses a close reason outside closing and closed, and a closing that is not stale', () => {
    const problem = refusal(
      'says why it closed when, and only when, it closes or closed',
    );

    expect(() =>
      configPullRequestStageOf({ ...opened, closedBecause: 'stale' }),
    ).toThrow(problem);
    expect(() =>
      configPullRequestStageOf({ ...opened, state: 'closed' }),
    ).toThrow(problem);
    expect(() =>
      configPullRequestStageOf({
        ...opened,
        state: 'closing',
        closedBecause: 'by-person',
        dueAt: AT,
      }),
    ).toThrow(problem);
  });

  it('refuses the fields the live config moved on from unless it closes, or closed, as stale', () => {
    const problem = refusal(
      'names the fields the live config moved on from only once it closes, or closed, as stale',
    );

    expect(() =>
      configPullRequestStageOf({ ...opened, movedFields: ['tools'] }),
    ).toThrow(problem);
    expect(() =>
      configPullRequestStageOf({
        ...opened,
        state: 'closed',
        closedBecause: 'by-person',
        movedFields: ['tools'],
      }),
    ).toThrow(problem);
    expect(() =>
      configPullRequestStageOf({
        ...opened,
        state: 'closing',
        closedBecause: 'canary-failed',
        movedFields: ['tools'],
        dueAt: AT,
      }),
    ).toThrow(problem);
    expect(() =>
      configPullRequestStageOf({
        ...opened,
        state: 'closed',
        closedBecause: 'stale',
        movedFields: [],
      }),
    ).toThrow(problem);
  });

  it('refuses a reason unless it failed or is blocked', () => {
    const problem = refusal(
      'says why when, and only when, it failed or is blocked',
    );

    expect(() =>
      configPullRequestStageOf({ ...opening, reason: REASON }),
    ).toThrow(problem);
    expect(() =>
      configPullRequestStageOf({ ...NOTHING, state: 'failed' }),
    ).toThrow(problem);
  });

  it('refuses a pull request with no repository or file unless it failed', () => {
    expect(() => configPullRequestStageOf({ ...opening, path: null })).toThrow(
      refusal(
        'knows the repository and file it opens against unless it failed',
      ),
    );
  });

  it('refuses a due time outside opening, blocked and closing', () => {
    const problem = refusal(
      'is due to be tried when, and only when, it is opening, blocked or closing',
    );

    expect(() => configPullRequestStageOf({ ...opening, dueAt: null })).toThrow(
      problem,
    );
    expect(() => configPullRequestStageOf({ ...opened, dueAt: AT })).toThrow(
      problem,
    );
    expect(() =>
      configPullRequestStageOf({
        ...NOTHING,
        state: 'failed',
        reason: REASON,
        dueAt: AT,
      }),
    ).toThrow(problem);
  });

  it('reads a blocked pick with its source, reason, due time and since when, and refuses one without them', () => {
    const blocked: StoredConfigPullRequestStage = {
      ...opening,
      state: 'blocked',
      reason: REASON,
      blockedSince: AT,
    };

    expect(configPullRequestStageOf(blocked)).toMatchObject({
      kind: 'blocked',
      reason: REASON,
      dueAt: AT,
      blockedSince: AT,
    });
    expect(() =>
      configPullRequestStageOf({ ...blocked, blockedSince: null }),
    ).toThrow(
      refusal('knows since when it is blocked when, and only when, it is'),
    );
    expect(() =>
      configPullRequestStageOf({ ...opening, blockedSince: AT }),
    ).toThrow(
      refusal('knows since when it is blocked when, and only when, it is'),
    );
    expect(() =>
      configPullRequestStageOf({ ...blocked, reason: null }),
    ).toThrow(refusal('says why when, and only when, it failed or is blocked'));
  });

  it('refuses when it merged, took effect or was undone unless it merged', () => {
    const problem = refusal(
      'knows when it merged, took effect or was undone only once merged',
    );

    expect(() => configPullRequestStageOf({ ...opened, mergedAt: AT })).toThrow(
      problem,
    );
    expect(() =>
      configPullRequestStageOf({ ...opened, state: 'merged' }),
    ).toThrow(problem);
    expect(() =>
      configPullRequestStageOf({
        ...opened,
        revert: { at: AT, by: null, reason: null },
      }),
    ).toThrow(problem);
  });
});
