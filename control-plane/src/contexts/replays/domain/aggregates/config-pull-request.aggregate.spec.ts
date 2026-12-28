import {
  BLOCKED_FOR_MS,
  BLOCKED_RETRY_MS,
  ConfigPullRequest,
  MAX_RETRIES,
} from '@replays/domain/aggregates/config-pull-request.aggregate';
import { ConfigPullRequestBlocked } from '@replays/domain/events/config-pull-request-blocked.event';
import { ConfigPullRequestClosed } from '@replays/domain/events/config-pull-request-closed.event';
import { ConfigPullRequestFailed } from '@replays/domain/events/config-pull-request-failed.event';
import { ConfigPullRequestMerged } from '@replays/domain/events/config-pull-request-merged.event';
import { ConfigPullRequestOpened } from '@replays/domain/events/config-pull-request-opened.event';
import { ConfigPullRequestReopened } from '@replays/domain/events/config-pull-request-reopened.event';
import { ConfigPullRequestRequested } from '@replays/domain/events/config-pull-request-requested.event';
import { ConfigPullRequestReverted } from '@replays/domain/events/config-pull-request-reverted.event';
import { ConfigPullRequestTransitionError } from '@replays/domain/exceptions/config-pull-request-transition.error';
import { InvalidConfigPullRequestError } from '@replays/domain/exceptions/invalid-config-pull-request.error';
import { BY, later, NOW, STATION } from '@replays/domain/replays.fake-spec';
import type { ChangeStatus } from '@replays/domain/services/change-status';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import { CommitSha } from '@replays/domain/value-objects/commit-sha.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { ConfigPullRequestReason } from '@replays/domain/value-objects/config-pull-request-reason.vo';
import { JudgeProposalId } from '@replays/domain/value-objects/judge-proposal-id.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { instanceOf } from '@shared-kernel/domain/instance-of.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { describe, expect, it } from 'vitest';

const PROPOSED = StationFingerprint.of('e'.repeat(64));

const BASED_ON = StationFingerprint.of('d'.repeat(64));

const ELSEWHERE = StationFingerprint.of('c'.repeat(64));

const liveAt = (
  fingerprint: StationFingerprint,
  status: ChangeStatus | null = null,
) => ({ fingerprint, status });

const PENDING = { kind: 'pending' } as const;

const LIVE = { kind: 'live' } as const;

const LINK = PullRequestUrl.of('https://github.com/acme/platform/pull/7');

const OPENED = {
  url: LINK,
  number: 7,
  hostId: 707,
  repository: Repository.of('Acme/Platform'),
  basedOn: BASED_ON,
  proposing: PROPOSED,
};

const SOURCE = {
  repository: Repository.of('acme/platform'),
  path: 'teams/core/delivery.tf',
};

const picked = (source: typeof SOURCE | null = SOURCE) =>
  ConfigPullRequest.pick({
    id: ConfigPullRequestId.of('pr_1'),
    searchId: SearchId.of('5d1e2f3a-4b5c-4d6e'),
    candidateId: CandidateId.of('candidate_terse'),
    station: STATION,
    stationKey: 'build',
    candidateName: CandidateName.rehydrate('terse'),
    lineKey: 'delivery',
    source,
    at: NOW,
    by: BY,
  });

describe('ConfigPullRequest', () => {
  it('opens on its own branch, due at once, and records the pick', () => {
    const pullRequest = picked();
    const [wanted] = pullRequest.pullEvents();

    expect(pullRequest.current).toBe('opening');
    expect(pullRequest.branch).toBe('spotlight/search-5d1e2f3a-terse');
    expect(pullRequest.repository?.value).toBe('acme/platform');
    expect(pullRequest.isDue(NOW)).toBe(true);
    expect(wanted).toBeInstanceOf(ConfigPullRequestRequested);
    expect(instanceOf(ConfigPullRequestRequested, wanted).change).toMatchObject(
      {
        resource: 'config-pull-request',
        action: 'created',
        key: 'spotlight/search-5d1e2f3a-terse',
      },
    );
  });

  it('fails at once when the line names no source, and says so', () => {
    const pullRequest = picked(null);

    expect(pullRequest.current).toBe('failed');
    expect(pullRequest.reason?.code).toBe('no-source');
    expect(pullRequest.dueAt).toBeNull();
    expect(pullRequest.pullEvents()).toContainEqual(
      new ConfigPullRequestFailed(
        ConfigPullRequestId.of('pr_1'),
        STATION.workspaceId,
        present(pullRequest.reason),
      ),
    );
  });

  it('says so when it fails after it was opening', () => {
    const opening = picked();

    opening.pullEvents();

    const reason = ConfigPullRequestReason.of({
      code: 'base-changed',
      message: 'moved on',
    });

    expect(opening.failed(reason, NOW).pullEvents()).toEqual([
      new ConfigPullRequestFailed(
        ConfigPullRequestId.of('pr_1'),
        STATION.workspaceId,
        reason,
      ),
    ]);
  });

  it.each([
    { merged: true, current: 'merged' },
    { merged: false, current: 'closed' },
  ])(
    'tells nobody that one opened that was $current before Spotlight knew of it, and starts no canary for it',
    ({ merged, current }) => {
      const blocked = picked().blocked(
        ConfigPullRequestReason.of({
          code: 'base-changed',
          message: 'moved on',
        }),
        NOW,
      );

      blocked.pullEvents();

      const settled = blocked.openedAndSettled(
        OPENED,
        { merged, at: later(1) },
        later(2),
      );

      expect(settled).toMatchObject({
        current,
        number: 7,
        canaryRoute: null,
        basedOn: BASED_ON,
        proposing: PROPOSED,
        stateAt: later(1),
      });
      expect(settled.pullEvents().map((each) => each.kind)).toEqual([
        'config-pull-request.unblocked',
        `config-pull-request.${current}`,
      ]);
    },
  );

  it('knows the files of the commit it kept, and of no other that its pull request holds', () => {
    const kept = picked().commit(CommitSha.of('c1'), ['prompts/b-2.md'], NOW);

    expect(kept.holding(CommitSha.of('c1'), later(1))).toMatchObject({
      lastCommit: 'c1',
      madeFiles: ['prompts/b-2.md'],
    });
    expect(kept.holding(CommitSha.of('c2'), later(1))).toMatchObject({
      lastCommit: 'c2',
      madeFiles: [],
    });
    expect(kept.withoutMadeFiles()).toMatchObject({
      lastCommit: 'c1',
      madeFiles: [],
    });
  });

  it('is still claimed while nothing but its commit was kept since', () => {
    const at = (version: number) => partial<ConfigPullRequest>({ version });
    const claimed = picked();

    expect(claimed.isStillClaimed(at(1))).toBe(true);
    expect(claimed.isStillClaimed(at(2))).toBe(false);
    expect(claimed.isStillClaimed(null)).toBe(false);
  });

  it('retries later after a failure, and fails after the last try', () => {
    let pullRequest = picked();

    pullRequest = pullRequest.tried('GitHub is down', NOW);

    expect(pullRequest.current).toBe('opening');
    expect(pullRequest.isDue(NOW)).toBe(false);
    expect(pullRequest.isDue(later(30_000))).toBe(true);

    for (let retries = 1; retries < MAX_RETRIES; retries += 1) {
      pullRequest = pullRequest.tried('GitHub is down', NOW);
    }

    expect(pullRequest.current).toBe('failed');
    expect(pullRequest.reason).toMatchObject({
      code: 'github-error',
      message: 'GitHub is down',
    });
  });

  it('keeps a pick the file stops, holds the station, tries it again, and gives it up after a week (DOP-15)', () => {
    const reason = ConfigPullRequestReason.of({
      code: 'base-changed',
      message: 'moved on',
    });
    const opening = picked();

    opening.pullEvents();

    const blocked = opening.blocked(reason, NOW);

    expect(blocked).toMatchObject({
      current: 'blocked',
      reason,
      blockedSince: NOW,
      isOpen: true,
      repository: SOURCE.repository,
      path: SOURCE.path,
      dueAt: new Date(NOW.getTime() + BLOCKED_RETRY_MS),
    });
    expect(blocked.pullEvents()).toEqual([
      new ConfigPullRequestBlocked(
        ConfigPullRequestId.of('pr_1'),
        STATION.workspaceId,
        STATION.teamId,
        reason,
        NOW,
      ),
    ]);

    const retried = blocked.retryBlocked(later(1));

    expect(retried.isDue(later(1))).toBe(true);
    expect(retried.retryBlocked(later(2))).toBe(retried);

    const again = retried.blocked(reason, later(2));

    expect(again).toMatchObject({ current: 'blocked', blockedSince: NOW });
    expect(again.pullEvents()).toEqual([]);
    expect(again.tried('GitHub is down', later(3))).toMatchObject({
      current: 'blocked',
      retries: 0,
      dueAt: new Date(later(3).getTime() + BLOCKED_RETRY_MS),
    });
    expect(again.open(OPENED, later(4)).pullEvents()[0]).toBeInstanceOf(
      ConfigPullRequestOpened,
    );

    const gaveUp = again.blocked(
      reason,
      new Date(NOW.getTime() + BLOCKED_FOR_MS),
    );

    expect(gaveUp.current).toBe('failed');
    expect(gaveUp.reason).toMatchObject({
      code: 'base-changed',
      message:
        'Spotlight kept the pick for 7 days, but could not write it onto the file in the repository. moved on',
    });
    expect(gaveUp.pullEvents()[0]).toBeInstanceOf(ConfigPullRequestFailed);
    expect(
      again.tried('GitHub is down', new Date(NOW.getTime() + BLOCKED_FOR_MS))
        .current,
    ).toBe('failed');
  });

  it('names what it kept, when it gives up on claims for the judge', () => {
    const proposed = ConfigPullRequest.proposeJudge({
      id: ConfigPullRequestId.of('pr_judge'),
      proposalId: JudgeProposalId.of('proposal_1'),
      station: STATION,
      stationKey: 'build',
      lineKey: 'delivery',
      source: SOURCE,
      at: NOW,
      by: BY,
    });
    const missing = ConfigPullRequestReason.of({
      code: 'file-missing',
      message: 'gone',
    });

    expect(
      proposed
        .blocked(missing, NOW)
        .blocked(missing, new Date(NOW.getTime() + BLOCKED_FOR_MS)).reason
        ?.message,
    ).toBe(
      "Spotlight kept the judge's claims for 7 days, but could not write it onto the file in the repository. gone",
    );
  });

  it('fails rather than keeps a pick stopped by anything but its file, or whose live config moved on, and says when it stops waiting', () => {
    const unreachable = ConfigPullRequestReason.of({
      code: 'repository-unreachable',
      message: 'not installed',
    });

    expect(picked().blocked(unreachable, NOW)).toMatchObject({
      current: 'failed',
      reason: unreachable,
    });

    const blocked = picked().blocked(
      ConfigPullRequestReason.of({ code: 'file-missing', message: 'gone' }),
      NOW,
    );

    blocked.pullEvents();

    const movedOn = blocked.liveMovedOn(later(1));

    expect(movedOn.current).toBe('failed');
    expect(movedOn.reason?.code).toBe('live-changed');
    expect(movedOn.pullEvents().map((each) => each.kind)).toEqual([
      'config-pull-request.failed',
      'config-pull-request.unblocked',
    ]);
    expect(
      blocked
        .open(OPENED, later(1))
        .pullEvents()
        .map((each) => each.kind),
    ).toEqual(['config-pull-request.opened', 'config-pull-request.unblocked']);
  });

  it('opens with its link, is no longer due, and records the station config it proposes', () => {
    const opening = picked();

    opening.pullEvents();

    const opened = opening.open(OPENED, later(5));
    const [event] = opened.pullEvents();

    expect(opened.url?.value).toBe('https://github.com/acme/platform/pull/7');
    expect(opened.hostPullRequest).toEqual({
      repository: Repository.of('Acme/Platform'),
      number: 7,
    });
    expect(opened.repository?.value).toBe('Acme/Platform');
    expect(opened).toMatchObject({
      hostId: 707,
      basedOn: BASED_ON,
      checkedAt: later(5),
    });
    expect(opened.dueAt).toBeNull();
    expect(event).toBeInstanceOf(ConfigPullRequestOpened);
    expect(event).toMatchObject({
      pullRequestId: ConfigPullRequestId.of('pr_1'),
      workspaceId: STATION.workspaceId,
      teamId: STATION.teamId,
      stationId: STATION.stationId,
      proposing: PROPOSED,
      url: PullRequestUrl.of('https://github.com/acme/platform/pull/7'),
      at: later(5),
    });
  });

  describe('once it opened', () => {
    const opened = () => {
      const pullRequest = picked().open(OPENED, later(5));

      pullRequest.pullEvents();

      return pullRequest;
    };

    const closing = () => {
      const pullRequest = opened().closeIfStale(liveAt(ELSEWHERE), later(6));

      pullRequest.pullEvents();

      return pullRequest;
    };

    const closedEvent = (because: 'stale' | 'by-person', at: Date) =>
      new ConfigPullRequestClosed(
        ConfigPullRequestId.of('pr_1'),
        STATION.workspaceId,
        STATION.teamId,
        STATION.stationId,
        because,
        BASED_ON,
        PROPOSED,
        at,
      );

    it('stays open while the live config is the one it was based on, or the one it proposes', () => {
      const pullRequest = opened();

      expect(pullRequest.closeIfStale(liveAt(BASED_ON), later(6))).toBe(
        pullRequest,
      );
      expect(pullRequest.closeIfStale(liveAt(PROPOSED), later(6))).toBe(
        pullRequest,
      );
    });

    it('stays open when the live config changed only fields it leaves alone, before or after it opened (R11-P2-95)', () => {
      const pullRequest = opened();

      expect(pullRequest.isStale(liveAt(ELSEWHERE, PENDING))).toBe(false);
      expect(
        pullRequest.closeIfStale(liveAt(ELSEWHERE, PENDING), later(6)),
      ).toBe(pullRequest);
    });

    it.each([
      { live: liveAt(BASED_ON), standing: 'pending' },
      { live: liveAt(PROPOSED), standing: 'live' },
      { live: liveAt(ELSEWHERE, PENDING), standing: 'pending' },
      { live: liveAt(ELSEWHERE, { kind: 'live' }), standing: 'live' },
      {
        live: liveAt(ELSEWHERE, { kind: 'drift', fields: ['prompt'] }),
        standing: 'stale',
      },
      // Spotlight cannot tell which fields it writes.
      { live: liveAt(ELSEWHERE), standing: 'stale' },
      // Its station is gone.
      { live: null, standing: 'stale' },
    ])('is $standing against the live config $live', ({ live, standing }) => {
      expect(opened().standingAgainst(live)).toBe(standing);
      expect(closing().standingAgainst(live)).toBeNull();
    });

    it('is due to close as stale, naming them, once the live config moved on from fields it writes', () => {
      const stale = opened().closeIfStale(
        liveAt(ELSEWHERE, { kind: 'drift', fields: ['prompt', 'tools'] }),
        later(6),
      );

      expect(stale).toMatchObject({
        current: 'closing',
        closedBecause: 'stale',
        movedFields: ['prompt', 'tools'],
      });
      expect(stale.closed(later(7), later(7))).toMatchObject({
        current: 'closed',
        closedBecause: 'stale',
        movedFields: ['prompt', 'tools'],
      });
    });

    it('is due to close as stale, and still open for its station, when the live config changed to another one and Spotlight cannot tell which fields it writes, or the station is gone', () => {
      for (const live of [liveAt(ELSEWHERE), null]) {
        const stale = opened().closeIfStale(live, later(6));

        expect(stale).toMatchObject({
          current: 'closing',
          closedBecause: 'stale',
          isOpen: true,
        });
        expect(stale.isDue(later(6))).toBe(true);
        expect(stale.pullEvents()).toEqual([]);
      }
    });

    it('retries a failed close later, and closes as stale once the code host closed it', () => {
      const tried = closing().closeTried('GitHub is down', later(7));

      expect(tried.current).toBe('closing');
      expect(tried.isDue(later(7))).toBe(false);
      expect(tried.isDue(later(7 + 30_000))).toBe(true);

      const closed = tried.closed(later(8), later(8));

      expect(closed).toMatchObject({
        current: 'closed',
        closedBecause: 'stale',
        closeFailure: null,
        dueAt: null,
      });
      expect(closed.pullEvents()).toEqual([closedEvent('stale', later(8))]);
    });

    it('closes as stale with the failure recorded after the last failed try', () => {
      let pullRequest = closing();

      for (let retries = 0; retries < MAX_RETRIES; retries += 1) {
        pullRequest = pullRequest.closeTried('GitHub is down', later(7));
      }

      expect(pullRequest).toMatchObject({
        current: 'closed',
        closedBecause: 'stale',
        dueAt: null,
      });
      expect(pullRequest.closeFailure).toMatchObject({
        code: 'github-error',
        message: 'GitHub is down',
      });
    });

    it('closes as stale with the failure recorded when the code host refuses the close for good', () => {
      const failed = closing().closeFailed(
        ConfigPullRequestReason.of({
          code: 'repository-unreachable',
          message: 'not installed',
        }),
        later(7),
      );

      expect(failed).toMatchObject({
        current: 'closed',
        closedBecause: 'stale',
      });
      expect(failed.closeFailure?.code).toBe('repository-unreachable');
    });

    it('records a close on the code host during closing as stale', () => {
      const closed = closing().recordHostClose({
        merged: false,
        at: later(9),
      });

      expect(closed).toMatchObject({
        current: 'closed',
        closedBecause: 'stale',
      });
      expect(closed.pullEvents()).toEqual([closedEvent('stale', later(9))]);
    });

    it('records a close on the code host while it is open as by a person', () => {
      const closed = opened().recordHostClose({
        merged: false,
        at: later(9),
      });

      expect(closed).toMatchObject({
        current: 'closed',
        closedBecause: 'by-person',
      });
      expect(closed.pullEvents()).toEqual([closedEvent('by-person', later(9))]);
    });

    it('records a merge on the code host while open, while closing, and after it closed for any reason', () => {
      const closedStale = closing().closeFailed(
        ConfigPullRequestReason.of({ code: 'github-error', message: '422' }),
        later(8),
      );
      const closedByPerson = opened().recordHostClose({
        merged: false,
        at: later(8),
      });

      for (const pullRequest of [
        opened(),
        closing(),
        closedStale,
        closedByPerson,
      ]) {
        pullRequest.pullEvents();

        const merged = pullRequest.recordHostClose({
          merged: true,
          at: later(9),
        });

        expect(merged).toMatchObject({
          current: 'merged',
          closedBecause: null,
          closeFailure: null,
          dueAt: null,
        });
        expect(merged.pullEvents()).toEqual([
          new ConfigPullRequestMerged(
            ConfigPullRequestId.of('pr_1'),
            STATION.workspaceId,
            STATION.teamId,
            STATION.stationId,
            later(9),
          ),
        ]);
      }
    });

    it('ignores a close on the code host once it merged or closed, and is never stale after it merged', () => {
      const merged = opened().recordHostClose({ merged: true, at: later(9) });
      const closed = opened().recordHostClose({
        merged: false,
        at: later(9),
      });

      merged.pullEvents();
      closed.pullEvents();

      expect(merged.recordHostClose({ merged: false, at: later(10) })).toBe(
        merged,
      );
      const closedAgain = closed.recordHostClose({
        merged: false,
        at: later(10),
      });

      expect(closedAgain).toMatchObject({
        current: 'closed',
        closedBecause: 'by-person',
        stateAt: later(10),
      });
      expect(closedAgain.pullEvents()).toEqual([]);
      expect(merged.closeIfStale(liveAt(ELSEWHERE), later(10))).toBe(merged);
    });

    it('reopens once it closed, saying why it had closed, and ignores a reopen otherwise', () => {
      const closed = opened().recordHostClose({
        merged: false,
        at: later(9),
      });

      closed.pullEvents();

      const reopened = closed.reopened(later(10));

      expect(reopened).toMatchObject({
        current: 'opened',
        closedBecause: null,
        checkedAt: later(10),
      });
      expect(reopened.pullEvents()).toEqual([
        new ConfigPullRequestReopened(
          ConfigPullRequestId.of('pr_1'),
          STATION.workspaceId,
          STATION.teamId,
          STATION.stationId,
          'by-person',
          PROPOSED,
          later(10),
        ),
      ]);

      const again = reopened.reopened(later(11));

      expect(again.current).toBe('opened');
      expect(again.pullEvents()).toEqual([]);
    });

    it('goes on closing when it hears of a person’s close after the reopen that followed it', () => {
      const closing = opened().closeAfterCanary(later(8)).reopened(later(10));

      expect(
        closing.recordHostClose({
          merged: false,
          at: later(9),
          stateAt: later(9),
        }),
      ).toBe(closing);
      expect(closing.current).toBe('closing');
      expect(
        closing.recordHostClose({
          merged: false,
          at: later(11),
          stateAt: later(11),
        }).current,
      ).toBe('closed');
    });

    it('reopens after Spotlight closed it by the time GitHub gave, whatever its own clock says', () => {
      const closed = closing().closed(later(60_000), later(10));

      expect(closed.stateAt).toEqual(later(10));
      expect(closed.reopened(later(12)).current).toBe('opened');
    });

    it('keeps the last time GitHub gave when it gave up closing, as nothing closed there', () => {
      const failed = closing()
        .reopened(later(10))
        .closeFailed(
          ConfigPullRequestReason.of({ code: 'github-error', message: '422' }),
          later(60_000),
        );

      expect(failed.stateAt).toEqual(later(10));
    });

    it('closes when GitHub, asked, still shows it closed in the second of its reopen', () => {
      const second = new Date('2026-11-12T10:00:00.000Z');
      const reopened = opened().reopened(second);

      expect(
        reopened.recordHostClose({ merged: false, at: second }).current,
      ).toBe('closed');
      expect(
        reopened.recordHostClose({
          merged: false,
          at: second,
          stateAt: second,
        }).current,
      ).toBe('opened');
    });

    it('stays open when it hears of the close after the reopen that followed it, and closed after a reopen older than its close', () => {
      const pullRequest = opened();

      pullRequest.pullEvents();

      const reopened = pullRequest.reopened(later(10));

      expect(
        reopened.recordHostClose({
          merged: false,
          at: later(9),
          stateAt: later(9),
        }),
      ).toBe(reopened);
      expect(reopened.pullEvents()).toEqual([]);

      const closed = pullRequest.recordHostClose({
        merged: false,
        at: later(12),
      });

      expect(closed.reopened(later(11))).toBe(closed);
    });

    it('records when it was last checked against the code host', () => {
      expect(opened().checked(later(20)).checkedAt).toEqual(later(20));
    });

    it('cannot be closed by Spotlight unless it is closing', () => {
      expect(() => opened().closed(later(9), null)).toThrow(
        ConfigPullRequestTransitionError,
      );
      expect(() => opened().closed(later(9), null)).toThrow(
        /opened, not closing/,
      );
    });
  });

  describe('once merged (B2)', () => {
    const merged = () => {
      const pullRequest = picked()
        .open(OPENED, later(5))
        .recordHostClose({ merged: true, at: later(9) });

      pullRequest.pullEvents();
      return pullRequest;
    };

    const REVERT = PullRequestUrl.of('https://github.com/acme/platform/pull/8');

    it('knows when it merged, and when the station first took the config it proposed', () => {
      const pullRequest = merged();

      expect(pullRequest).toMatchObject({
        mergedAt: later(9),
        appliedAt: null,
        revert: null,
      });

      const applied = pullRequest.liveSeen(liveAt(PROPOSED), later(10));

      expect(applied.appliedAt).toEqual(later(10));
      expect(applied.liveSeen(liveAt(PROPOSED), later(11))).toBe(applied);
      expect(pullRequest.liveSeen(liveAt(BASED_ON), later(10))).toBe(
        pullRequest,
      );
      expect(pullRequest.liveSeen(null, later(10))).toBe(pullRequest);
    });

    it('is undone once an apply brings back the config it was based on after it took effect, and not by an unrelated config', () => {
      const applied = merged().liveSeen(liveAt(PROPOSED), later(10));

      expect(applied.liveSeen(liveAt(ELSEWHERE), later(11))).toBe(applied);

      const undone = applied.liveSeen(liveAt(BASED_ON), later(12));

      expect(undone.revert).toEqual({ at: later(12), by: null, reason: null });
      expect(undone.pullEvents()).toEqual([
        new ConfigPullRequestReverted(
          ConfigPullRequestId.of('pr_1'),
          STATION.workspaceId,
          STATION.teamId,
          STATION.stationId,
          null,
          later(12),
          BASED_ON,
          PROPOSED,
        ),
      ]);
      expect(undone.liveSeen(liveAt(PROPOSED), later(13))).toBe(undone);
    });

    it('takes effect once every field it writes is live, though a team changed other fields before it merged, and is undone once they are back (R11-P2-95)', () => {
      const pullRequest = merged();

      expect(pullRequest.liveSeen(liveAt(ELSEWHERE, PENDING), later(10))).toBe(
        pullRequest,
      );

      const applied = pullRequest.liveSeen(liveAt(ELSEWHERE, LIVE), later(10));

      expect(applied).toMatchObject({ appliedAt: later(10), revertable: true });
      expect(
        applied.liveSeen(
          liveAt(ELSEWHERE, { kind: 'drift', fields: ['tools'] }),
          later(11),
        ),
      ).toBe(applied);

      const undone = applied.liveSeen(liveAt(ELSEWHERE, PENDING), later(12));

      expect(undone.revert).toEqual({ at: later(12), by: null, reason: null });
      expect(undone.revertable).toBe(false);
    });

    it('records a revert pull request once, and only once merged', () => {
      const revert = { at: later(12), by: REVERT, reason: 'It broke builds' };
      const reverted = merged().reverted(revert);

      expect(reverted.revert).toEqual(revert);
      expect(reverted.pullEvents()).toEqual([
        new ConfigPullRequestReverted(
          ConfigPullRequestId.of('pr_1'),
          STATION.workspaceId,
          STATION.teamId,
          STATION.stationId,
          REVERT,
          later(12),
          BASED_ON,
          PROPOSED,
        ),
      ]);
      expect(reverted.reverted({ ...revert, at: later(13) })).toBe(reverted);

      const opened = picked().open(OPENED, later(5));

      expect(opened.reverted(revert)).toBe(opened);
    });
  });

  it('stands in for the offer to raise its ceiling while it is open, and only that ceiling (R11 F1)', () => {
    const raising = ConfigPullRequest.proposeCeiling({
      id: ConfigPullRequestId.of('pr_ceiling'),
      raise: present(
        CeilingRaise.of({
          ceiling: 'replay_check',
          onStation: false,
          written: Money.of(8, 'USD'),
          needed: Money.of(31.82, 'USD'),
        }),
      ),
      station: STATION,
      stationKey: 'build',
      lineKey: 'delivery',
      source: SOURCE,
      at: NOW,
      by: BY,
    });
    const opened = raising.open(OPENED, later(5));

    expect(raising.raisesWhileOpen('replay_check')).toBe(true);
    expect(opened.raisesWhileOpen('replay_check')).toBe(true);
    expect(opened.raisesWhileOpen('search')).toBe(false);
    expect(
      opened
        .recordHostClose({ merged: true, at: later(6) })
        .raisesWhileOpen('replay_check'),
    ).toBe(false);
    expect(picked().raisesWhileOpen('search')).toBe(false);
  });

  describe('a revert of a pick that made the station worse (R11-P3-45)', () => {
    const live = () =>
      picked()
        .open(OPENED, later(5))
        .recordHostClose({ merged: true, at: later(9) })
        .liveSeen(liveAt(PROPOSED), later(10));

    const revertOf = (of: ConfigPullRequest) =>
      ConfigPullRequest.proposeRevert({
        id: ConfigPullRequestId.of('pr_2'),
        of,
        lineKey: 'delivery',
        source: SOURCE,
        at: later(20),
        by: BY,
      });

    it('undoes a merged pick the station runs, on its own branch, as a person decides', () => {
      const pick = live();
      const revert = revertOf(pick);
      const [wanted] = revert.pullEvents();

      expect(pick.revertable).toBe(true);
      expect(revert.reverts).toEqual(pick.id);
      expect(revert.searchId).toBeNull();
      expect(revert.current).toBe('opening');
      expect(revert.station).toEqual(pick.station);
      expect(revert.branch).toBe('spotlight/revert-pr_1');
      expect(
        instanceOf(ConfigPullRequestRequested, wanted).change,
      ).toMatchObject({ resource: 'config-pull-request', action: 'created' });
    });

    it('reverts only a pick the station runs and nothing undid yet', () => {
      const unmerged = picked().open(OPENED, later(5));
      const unapplied = unmerged.recordHostClose({
        merged: true,
        at: later(9),
      });
      const undone = live().liveSeen(liveAt(BASED_ON), later(12));

      for (const each of [unmerged, unapplied, undone]) {
        expect(each.revertable).toBe(false);
        expect(() => revertOf(each)).toThrow(InvalidConfigPullRequestError);
      }
      expect(revertOf(live()).revertable).toBe(false);
    });

    it('fails at once when the config changed after the pick, so the station is not held for a week', () => {
      const changed = ConfigPullRequestReason.of({
        code: 'base-changed',
        message: 'model changed in the repository.',
        attribute: 'model',
      });
      const revert = revertOf(live()).blocked(changed, later(21));

      expect(revert.current).toBe('failed');
      expect(revert.isOpen).toBe(false);
      expect(revert.reason?.message).toBe(
        '`model` changed after the pick merged, so Spotlight leaves it as it is.',
      );
      expect(picked().blocked(changed, later(21)).current).toBe('blocked');
    });
  });
});
