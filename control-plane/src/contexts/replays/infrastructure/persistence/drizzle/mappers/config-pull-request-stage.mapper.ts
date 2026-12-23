import type {
  ClosedAs,
  ConfigPullRequestRevert,
  ConfigPullRequestSource,
  ConfigPullRequestStage,
  PullRequestOnHost,
} from '@replays/domain/aggregates/config-pull-request.aggregate';
import type { ConfigPath } from '@replays/domain/value-objects/config-path.vo';
import type { ConfigPullRequestReason } from '@replays/domain/value-objects/config-pull-request-reason.vo';
import type {
  ConfigPullRequestCloseReason,
  ConfigPullRequestState,
} from '@replays/domain/value-objects/config-pull-request-state';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';

export interface StoredConfigPullRequestStage {
  readonly state: ConfigPullRequestState;
  readonly repository: Repository | null;
  readonly path: ConfigPath | null;
  readonly url: PullRequestUrl | null;
  readonly number: number | null;
  readonly hostId: number | null;
  readonly basedOn: StationFingerprint | null;
  readonly proposing: StationFingerprint | null;
  readonly checkedAt: Date | null;
  readonly reopenedAt: Date | null;
  readonly closedBecause: ConfigPullRequestCloseReason | null;
  readonly closeFailure: ConfigPullRequestReason | null;
  readonly movedFields: readonly string[] | null;
  readonly reason: ConfigPullRequestReason | null;
  readonly dueAt: Date | null;
  readonly blockedSince: Date | null;
  readonly mergedAt: Date | null;
  readonly appliedAt: Date | null;
  readonly revert: ConfigPullRequestRevert | null;
}

type Stored = StoredConfigPullRequestStage;

const HOST_FACTS =
  'has a pull request link, number, code host id, fingerprints and check time when, and only when, it opened';

const CLOSE_FAILURE = 'records a close failure only once it closed as stale';

const CLOSE_REASON =
  'says why it closed when, and only when, it closes or closed';

const MOVED_FIELDS =
  'names the fields the live config moved on from only once it closes, or closed, as stale';

const REASON = 'says why when, and only when, it failed or is blocked';

const BLOCKED = 'knows since when it is blocked when, and only when, it is';

const SOURCE =
  'knows the repository and file it opens against unless it failed';

const DUE =
  'is due to be tried when, and only when, it is opening, blocked or closing';

const MERGE =
  'knows when it merged, took effect or was undone only once merged';

const inconsistent = (problem: string): InconsistentStateError =>
  new InconsistentStateError('config pull request', problem);

const refuseIf = (fault: boolean, problem: string): void => {
  if (fault) {
    throw inconsistent(problem);
  }
};

const refuseHostFacts = (stored: Stored): void =>
  refuseIf(
    [
      stored.url,
      stored.number,
      stored.hostId,
      stored.basedOn,
      stored.proposing,
      stored.checkedAt,
      stored.reopenedAt,
    ].some((each) => each !== null),
    HOST_FACTS,
  );

const sourceOf = (stored: Stored): ConfigPullRequestSource => {
  const { repository, path } = stored;

  if (repository === null || path === null) {
    throw inconsistent(SOURCE);
  }

  return { repository, path };
};

const onHostOf = (stored: Stored): PullRequestOnHost => {
  const { url, number, hostId, basedOn, proposing, checkedAt, reopenedAt } =
    stored;

  if (
    url === null ||
    number === null ||
    hostId === null ||
    basedOn === null ||
    proposing === null ||
    checkedAt === null
  ) {
    throw inconsistent(HOST_FACTS);
  }

  return {
    ...sourceOf(stored),
    url,
    number,
    hostId,
    basedOn,
    proposing,
    checkedAt,
    reopenedAt,
  };
};

const dueAtOf = (stored: Stored): Date => {
  if (stored.dueAt === null) {
    throw inconsistent(DUE);
  }

  return stored.dueAt;
};

const movedFieldsOf = (stored: Stored): readonly string[] | null => {
  refuseIf(
    stored.movedFields !== null &&
      (stored.closedBecause !== 'stale' || stored.movedFields.length === 0),
    MOVED_FIELDS,
  );

  return stored.movedFields;
};

const closedAsOf = (stored: Stored): ClosedAs => {
  const { closedBecause, closeFailure } = stored;
  const movedFields = movedFieldsOf(stored);

  switch (closedBecause) {
    case 'stale':
      return { closedBecause, closeFailure, movedFields };
    case 'canary-failed':
      return { closedBecause, closeFailure, movedFields: null };
    case 'by-person':
      if (closeFailure !== null) {
        throw inconsistent(CLOSE_FAILURE);
      }

      return { closedBecause, closeFailure, movedFields: null };
    case null:
      throw inconsistent(CLOSE_REASON);
  }
};

const refuseMergeFacts = (stored: Stored): void =>
  refuseIf(
    stored.mergedAt !== null ||
      stored.appliedAt !== null ||
      stored.revert !== null,
    MERGE,
  );

const refuseOpenFacts = (stored: Stored): void => {
  refuseIf(stored.closeFailure !== null, CLOSE_FAILURE);
  refuseIf(stored.closedBecause !== null, CLOSE_REASON);
  refuseIf(stored.reason !== null, REASON);
};

export const configPullRequestStageOf = (
  stored: Stored,
): ConfigPullRequestStage => {
  const { state } = stored;

  if (state !== 'merged') {
    refuseMergeFacts(stored);
  }
  if (state !== 'blocked') {
    refuseIf(stored.blockedSince !== null, BLOCKED);
  }
  if (state !== 'closing' && state !== 'closed') {
    refuseIf(stored.movedFields !== null, MOVED_FIELDS);
  }

  switch (state) {
    case 'opening':
      refuseHostFacts(stored);
      refuseOpenFacts(stored);

      return { kind: state, ...sourceOf(stored), dueAt: dueAtOf(stored) };
    case 'blocked': {
      const { reason, blockedSince } = stored;

      refuseHostFacts(stored);
      refuseIf(stored.closeFailure !== null, CLOSE_FAILURE);
      refuseIf(stored.closedBecause !== null, CLOSE_REASON);

      if (reason === null) {
        throw inconsistent(REASON);
      }
      if (blockedSince === null) {
        throw inconsistent(BLOCKED);
      }

      return {
        kind: state,
        ...sourceOf(stored),
        dueAt: dueAtOf(stored),
        reason,
        blockedSince,
      };
    }
    case 'opened': {
      const onHost = onHostOf(stored);

      refuseOpenFacts(stored);
      refuseIf(stored.dueAt !== null, DUE);

      return { kind: state, ...onHost };
    }
    case 'merged': {
      const onHost = onHostOf(stored);
      const { mergedAt, appliedAt, revert } = stored;

      refuseOpenFacts(stored);
      refuseIf(stored.dueAt !== null, DUE);

      if (mergedAt === null) {
        throw inconsistent(MERGE);
      }

      return { kind: state, ...onHost, mergedAt, appliedAt, revert };
    }
    case 'closing': {
      const onHost = onHostOf(stored);

      const { closedBecause } = stored;

      refuseIf(stored.closeFailure !== null, CLOSE_FAILURE);
      refuseIf(stored.reason !== null, REASON);

      if (closedBecause === null || closedBecause === 'by-person') {
        throw inconsistent(CLOSE_REASON);
      }

      const movedFields = movedFieldsOf(stored);

      return {
        kind: state,
        ...onHost,
        dueAt: dueAtOf(stored),
        ...(closedBecause === 'stale'
          ? { closingBecause: closedBecause, movedFields }
          : { closingBecause: closedBecause, movedFields: null }),
      };
    }
    case 'closed': {
      const onHost = onHostOf(stored);
      const closedAs = closedAsOf(stored);

      refuseIf(stored.reason !== null, REASON);
      refuseIf(stored.dueAt !== null, DUE);

      return { kind: state, ...onHost, ...closedAs };
    }
    case 'failed': {
      const { repository, path, reason } = stored;

      refuseHostFacts(stored);
      refuseIf(stored.closeFailure !== null, CLOSE_FAILURE);
      refuseIf(stored.closedBecause !== null, CLOSE_REASON);

      if (reason === null) {
        throw inconsistent(REASON);
      }

      refuseIf(
        (repository === null) !== (path === null),
        'knows both the repository and the file it opens against, or neither',
      );
      refuseIf(stored.dueAt !== null, DUE);

      return {
        kind: state,
        source: repository && path ? { repository, path } : null,
        reason,
      };
    }
  }
};
