import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  Notice,
  type NoticeStanding,
} from '@work/domain/aggregates/notice.aggregate';
import { InvalidNoticeExternalLinkError } from '@work/domain/exceptions/invalid-notice-external-link.error';
import { InvalidNoticeError } from '@work/domain/exceptions/invalid-notice.error';
import { NoticeAutoResolveError } from '@work/domain/exceptions/notice-auto-resolve.error';
import { NoticeExternalLink } from '@work/domain/value-objects/notice-external-link.vo';
import { noticeForm } from '@work/domain/value-objects/notice-form';
import { NoticeId } from '@work/domain/value-objects/notice-id.vo';
import { NoticeLink } from '@work/domain/value-objects/notice-link.vo';
import { NoticeSubject } from '@work/domain/value-objects/notice-subject.vo';
import { NoticeWording } from '@work/domain/value-objects/notice-wording.vo';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-10-01T09:00:00.000Z');

const later = (ms: number) => new Date(NOW.getTime() + ms);

const PERSON = UserId.of('user_1');

const created = (
  subject = 'replay-search search_1 iteration 3',
  addressee: UserId | null = PERSON,
) =>
  Notice.create({
    id: NoticeId.of('notice_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    addressee,
    form: 'ended',
    subject: NoticeSubject.of(subject),
    link: NoticeLink.of({
      path: 'lines/line_1/stations/station_1',
      label: 'Open the station',
    }),
    externalLink: NoticeExternalLink.of({
      url: 'https://github.com/acme/config/pull/12',
      label: 'Review the pull request',
    }),
    wording: NoticeWording.of({
      headline: 'The search stalled',
      points: ['Fix the claims.'],
    }),
    autoResolve: false,
    causeSince: null,
    at: NOW,
  });

describe('Notice', () => {
  it('is open to the team only while open and addressed to nobody', () => {
    const unaddressed = created(undefined, null);

    expect(unaddressed.openToTeam).toBe(true);
    expect(created().openToTeam).toBe(false);
    expect(unaddressed.resolve(later(1), null).openToTeam).toBe(false);
  });

  it('is created open, for one person only', () => {
    const notice = created();

    expect(notice.resolvedAt).toBeNull();
    expect(notice.version).toBe(0);
    expect(notice.isFor(PERSON)).toBe(true);
    expect(notice.isFor(UserId.of('user_2'))).toBe(false);
  });

  it('reopens once resolved, and leaves an open notice as it is', () => {
    const open = created();

    expect(open.resolve(later(3), null).reopen(later(4)).resolvedAt).toBeNull();
    expect(open.reopen(later(4))).toBe(open);
  });

  it('records that it was raised, resolved and reopened', () => {
    const open = created();
    expect(open.pullEvents().map((each) => each.kind)).toEqual([
      'notice.raised',
    ]);

    const reopened = open.resolve(later(3), null).reopen(later(4));

    expect(reopened.pullEvents().map((each) => each.kind)).toEqual([
      'notice.resolved',
      'notice.reopened',
    ]);
  });

  it('resolves once', () => {
    const resolved = created().resolve(later(3), null);

    expect(resolved.resolvedAt).toEqual(later(3));
    expect(resolved.resolve(later(4), null)).toBe(resolved);
  });

  it('links within its team by a path and an optional query', () => {
    expect(
      NoticeLink.of({
        path: 'insights?tab=patterns&pattern=pattern_1',
        label: 'Open it',
      }).path,
    ).toBe('insights?tab=patterns&pattern=pattern_1');
  });

  it('rejects a subject it cannot name, a form it does not know, a link out of its team or unnamed, and wording out of bounds', () => {
    expect(() => created(' ')).toThrow(InvalidNoticeError);
    expect(() => noticeForm('gossip')).toThrow(InvalidNoticeError);
    for (const path of [
      '',
      '/lines/1',
      'lines/../x',
      'https://x.test/y',
      'insights?',
      'insights?tab',
      'insights?tab=patterns&',
      'insights?tab=a?b=c',
      'insights?next=/w/x',
    ]) {
      expect(() => NoticeLink.of({ path, label: 'Open it' })).toThrow(
        InvalidNoticeError,
      );
    }
    for (const label of [' ', 'x'.repeat(61)]) {
      expect(() => NoticeLink.of({ path: 'lines/line_1', label })).toThrow(
        InvalidNoticeError,
      );
    }
    expect(() =>
      NoticeWording.of({ headline: ' ', points: ['A point.'] }),
    ).toThrow(InvalidNoticeError);
    expect(() => NoticeWording.of({ headline: 'Fine', points: [] })).toThrow(
      InvalidNoticeError,
    );
    expect(() =>
      NoticeWording.of({
        headline: 'Fine',
        points: Array.from({ length: 21 }, () => 'A point.'),
      }),
    ).toThrow(InvalidNoticeError);
  });

  it('links outside Spotlight only to a GitHub address, with a label', () => {
    expect(created().externalLink?.url).toBe(
      'https://github.com/acme/config/pull/12',
    );
    for (const url of [
      '',
      'http://github.com/acme/config/pull/12',
      'https://github.com.evil.test/acme',
      'https://user:secret@github.com/acme',
      'https://github.com/',
      'javascript:alert(1)',
      'lines/line_1',
      `https://github.com/${'x'.repeat(500)}`,
    ]) {
      expect(() =>
        NoticeExternalLink.of({ url, label: 'Review the pull request' }),
      ).toThrow(InvalidNoticeExternalLinkError);
    }
    for (const label of [' ', 'x'.repeat(61)]) {
      expect(() =>
        NoticeExternalLink.of({
          url: 'https://github.com/acme/config/pull/12',
          label,
        }),
      ).toThrow(InvalidNoticeExternalLinkError);
    }
  });

  it('rejects a stored notice resolved before it was created', () => {
    const notice = created();
    const state = {
      id: notice.id,
      workspaceId: notice.workspaceId,
      teamId: notice.teamId,
      addressee: notice.addressee,
      form: notice.form,
      subject: notice.subject,
      link: notice.link,
      externalLink: notice.externalLink,
      wording: notice.wording,
      autoResolve: false,
      causeSince: null,
      causeEndedAt: null,
      createdAt: NOW,
      resolvedAt: null,
      version: 1,
    };

    expect(Notice.rehydrate(state).version).toBe(1);
    expect(() => Notice.rehydrate({ ...state, resolvedAt: later(-1) })).toThrow(
      InconsistentStateError,
    );
  });
});

describe('who can resolve or reopen a notice', () => {
  const ACTS: NoticeStanding = {
    kind: 'team',
    team: TeamStanding.of({
      seesTeam: true,
      actsOnTeam: true,
      memberOfTeam: true,
    }),
  };
  const SEES: NoticeStanding = {
    kind: 'team',
    team: TeamStanding.of({
      seesTeam: true,
      actsOnTeam: false,
      memberOfTeam: false,
    }),
  };
  const AT = new Date('2026-11-20T09:00:00.000Z');

  const OPEN = { resolvedAt: null, autoResolve: false };
  const RESOLVED = { resolvedAt: AT, autoResolve: false };

  it('lets a person who acts on the team resolve it while it is open', () => {
    expect(Notice.resolvableBy(ACTS, OPEN)).toBe(true);
    expect(Notice.resolvableBy(ACTS, RESOLVED)).toBe(false);
  });

  it('lets a person who acts on the team reopen it once it is resolved', () => {
    expect(Notice.reopenableBy(ACTS, RESOLVED)).toBe(true);
    expect(Notice.reopenableBy(ACTS, OPEN)).toBe(false);
  });

  it('lets nobody resolve or reopen it who only sees the team', () => {
    expect(Notice.resolvableBy(SEES, OPEN)).toBe(false);
    expect(Notice.reopenableBy(SEES, RESOLVED)).toBe(false);
  });

  it('lets nobody resolve or reopen a notice that resolves itself', () => {
    const admin: NoticeStanding = { kind: 'workspace', isAdmin: true };

    for (const standing of [ACTS, admin]) {
      expect(
        Notice.resolvableBy(standing, { ...OPEN, autoResolve: true }),
      ).toBe(false);
      expect(
        Notice.reopenableBy(standing, { ...RESOLVED, autoResolve: true }),
      ).toBe(false);
    }
  });

  it('lets only an owner or admin resolve or reopen a notice about the whole workspace', () => {
    const admin: NoticeStanding = { kind: 'workspace', isAdmin: true };
    const member: NoticeStanding = { kind: 'workspace', isAdmin: false };
    const unseen = () => new Error('unseen');

    expect(Notice.resolvableBy(admin, OPEN)).toBe(true);
    expect(Notice.reopenableBy(admin, RESOLVED)).toBe(true);
    expect(Notice.resolvableBy(member, OPEN)).toBe(false);
    expect(() => {
      Notice.assertActedOnBy(member, unseen);
    }).toThrow('unseen');
  });
});

describe('what an agent asks', () => {
  const shownTo = (joined: boolean, form: 'asked' | 'advice' = 'asked') =>
    Notice.shownTo({
      form,
      teamId: 'team_1',
      addressee: null,
      person: UserId.of('user_1'),
      teamsSeen: new Set(['team_1']),
      teamsJoined: new Set(joined ? ['team_1'] : []),
      isAdmin: true,
    });

  it('is only for the team, also when an admin sees its tasks', () => {
    expect(shownTo(true)).toBe(true);
    expect(shownTo(false)).toBe(false);
    expect(shownTo(false, 'advice')).toBe(true);
  });
});

describe('what is unread', () => {
  const JOINED = new Date('2026-12-01T09:00:00.000Z');
  const BEFORE = new Date('2026-11-30T09:00:00.000Z');
  const unread = (
    raisedAt: Date,
    addressee: UserId | null = null,
    resolvedAt: Date | null = null,
  ) =>
    Notice.unread({
      resolvedAt,
      teamId: 'team_1',
      addressee,
      raisedAt,
      teamsJoined: new Map([['team_1', JOINED]]),
    });

  it('is what came since the person joined, and what names them', () => {
    expect(unread(JOINED)).toBe(true);
    expect(unread(BEFORE)).toBe(false);
    expect(unread(BEFORE, UserId.of('user_1'))).toBe(true);
    expect(unread(JOINED, null, JOINED)).toBe(false);
  });

  it('is all that is open to an admin who is not on the team', () => {
    expect(
      Notice.unread({
        resolvedAt: null,
        teamId: 'team_1',
        addressee: null,
        raisedAt: BEFORE,
        teamsJoined: new Map(),
      }),
    ).toBe(true);
  });
});

describe('a notice about the whole workspace', () => {
  const aboutWorkspace = (addressee: UserId | null, autoResolve = false) =>
    Notice.create({
      id: NoticeId.of('notice_ws'),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: null,
      addressee,
      form: 'advice',
      subject: NoticeSubject.of('host-outage pool:pool_1'),
      link: NoticeLink.of({ path: 'settings/runners', label: 'Open runners' }),
      externalLink: null,
      wording: NoticeWording.of({
        headline: 'dev-host is offline',
        points: ['Start a host.'],
      }),
      autoResolve,
      causeSince: null,
      at: new Date('2026-11-27T20:05:00.000Z'),
    });

  it('goes to the owners and admins, and to nobody else, whatever teams they see', () => {
    const shown = (isAdmin: boolean) =>
      Notice.shownTo({
        form: 'advice',
        teamId: null,
        addressee: null,
        person: UserId.of('user_1'),
        teamsSeen: new Set(['team_1']),
        teamsJoined: new Set(),
        isAdmin,
      });

    expect(shown(true)).toBe(true);
    expect(shown(false)).toBe(false);
    expect(aboutWorkspace(null).openToTeam).toBe(false);
  });

  it('has no addressee', () => {
    expect(() => aboutWorkspace(UserId.of('user_1'))).toThrow(
      InvalidNoticeError,
    );
  });

  it('always reaches the workspace, needing no team', () => {
    expect(
      Notice.deliverable({
        aboutWorkspace: true,
        teamExists: false,
        addressee: null,
        addresseeSeesTeam: false,
      }),
    ).toBe(true);
  });

  it('stays open, when it resolves itself, until Spotlight resolves it, and a person can neither resolve nor reopen it', () => {
    const outage = aboutWorkspace(null, true);
    const at = new Date('2026-11-27T20:06:00.000Z');

    expect(outage.autoResolve).toBe(true);
    expect(() => outage.resolveByPerson(at)).toThrow(NoticeAutoResolveError);
    expect(outage.resolvedAt).toBeNull();

    const resolved = outage.resolve(at, null);

    expect(resolved.resolvedAt).toEqual(at);
    expect(() => resolved.reopen(at)).toThrow(NoticeAutoResolveError);
  });

  const T = (minutes: number) =>
    new Date(Date.parse('2026-11-28T08:00:00.000Z') + minutes * 60_000);
  const backAt = (minutes: number, handledAt = T(minutes)) => ({
    link: NoticeLink.of({
      path: 'settings/runners?again=1',
      label: 'Open runners again',
    }),
    externalLink: null,
    wording: NoticeWording.of({
      headline: 'The hosts are offline again',
      points: ['Start a host.'],
    }),
    autoResolve: true,
    cameBackAt: T(minutes),
    at: handledAt,
  });
  const comesBack = () => aboutWorkspace(null, true);

  describe('that a person may also resolve', () => {
    const again = (minutes: number) => ({
      ...backAt(minutes),
      autoResolve: false,
    });
    const dismissible = () => comesBack().cameBack(again(1));

    it('is ongoing until it is resolved, by a person or by Spotlight', () => {
      expect(Notice.ongoing(dismissible())).toBe(true);
      expect(Notice.ongoing(dismissible().resolveByPerson(T(2)))).toBe(false);
      expect(Notice.ongoing(dismissible().resolve(T(2), T(2)))).toBe(false);
      expect(Notice.ongoing(aboutWorkspace(null, false))).toBe(false);
    });

    it('is ongoing when a person reopens it, only while its cause has not ended', () => {
      const ended = dismissible().resolve(T(2), T(2));

      expect(
        Notice.ongoing(dismissible().resolveByPerson(T(2)).reopen(T(3))),
      ).toBe(true);
      expect(Notice.ongoing(ended.reopen(T(3)))).toBe(false);
      expect(Notice.ongoing(ended.reopen(T(3)).cameBack(again(4)))).toBe(true);
    });

    it('stays open when a person reopened it after its cause ended, until the person or a later end resolves it', () => {
      const reopened = dismissible().resolve(T(2), T(2)).reopen(T(3));

      expect(reopened.resolve(T(4), null)).toBe(reopened);
      expect(reopened.resolveByPerson(T(4)).resolvedAt).toEqual(T(4));
      expect(
        reopened.cameBack(again(5)).resolve(T(6), T(6)).resolvedAt,
      ).toEqual(T(6));
    });

    it('stays resolved for what it already told, and is raised again by something later', () => {
      const dismissed = dismissible().resolveByPerson(T(2));

      expect(dismissed.cameBack(again(1))).toBe(dismissed);
      expect(dismissed.cameBack(again(3)).resolvedAt).toBeNull();
    });

    it('stays resolved for what it already told, also after an earlier end', () => {
      const dismissed = dismissible()
        .resolve(T(2), T(2))
        .cameBack(again(3))
        .resolveByPerson(T(4));

      expect(dismissed.cameBack(again(3))).toBe(dismissed);
    });
  });

  it('is ongoing until its cause ends when it resolves itself, also when nobody knows since when', () => {
    expect(comesBack().causeSince).toBeNull();
    expect(Notice.ongoing(comesBack())).toBe(true);
    expect(Notice.ongoing(comesBack().resolve(T(1), null))).toBe(false);
  });

  it('does not come back when it follows no cause', () => {
    const resolved = aboutWorkspace(null, false).resolveByPerson(T(1));

    expect(resolved.cameBack(backAt(5))).toBe(resolved);
  });
  const kindsOf = (notice: Notice) =>
    notice.pullEvents().map((each) => each.kind);

  it('is raised again, open and unread with the wording and links of now, when its cause comes back after it ended', () => {
    const resolved = comesBack().resolve(T(1), T(0));
    resolved.pullEvents();

    const raised = resolved.cameBack(backAt(5));

    expect(raised.resolvedAt).toBeNull();
    expect(raised.createdAt).toEqual(T(5));
    expect(raised.causeSince).toEqual(T(5));
    expect(raised.wording.headline).toBe('The hosts are offline again');
    expect(raised.link.label).toBe('Open runners again');
    expect(raised.id).toBe(resolved.id);
    expect(kindsOf(raised)).toEqual(['notice.raised']);
  });

  it('stays resolved for a return from before its cause ended, as one delivered late', () => {
    const resolved = comesBack().resolve(T(10), T(5));

    expect(resolved.cameBack(backAt(4, T(20)))).toBe(resolved);
    expect(resolved.cameBack(backAt(5, T(20)))).toBe(resolved);
  });

  it('says what it is about now when its cause comes back while it is open, with its raised time as it was and no event, and the same or an earlier return changes nothing', () => {
    const open = comesBack();
    open.pullEvents();

    const back = {
      ...backAt(5),
      externalLink: NoticeExternalLink.of({
        url: 'https://github.com/acme/platform/pull/7',
        label: 'Review the pull request',
      }),
    };
    const kept = open.cameBack(back);

    expect(kept.resolvedAt).toBeNull();
    expect(kept.causeSince).toEqual(T(5));
    expect(kept.createdAt).toEqual(open.createdAt);
    expect(kept.wording).toBe(back.wording);
    expect(kept.link).toBe(back.link);
    expect(kept.externalLink).toBe(back.externalLink);
    expect(kindsOf(kept)).toEqual([]);
    expect(kept.cameBack(backAt(5))).toBe(kept);
    expect(kept.cameBack(backAt(3))).toBe(kept);
  });

  it('stays open when an end from before its cause came back arrives after the comeback', () => {
    const kept = comesBack().cameBack(backAt(5));

    expect(kept.resolve(T(9), T(4))).toBe(kept);

    const ended = kept.resolve(T(9), T(6));

    expect(ended.resolvedAt).toEqual(T(9));
    expect(ended.causeEndedAt).toEqual(T(6));
  });

  it('orders by the times of its cause alone, with the handling clock frozen or behind', () => {
    const frozen = T(0);
    const resolved = comesBack().resolve(frozen, T(10));

    expect(resolved.cameBack(backAt(9, frozen))).toBe(resolved);
    expect(resolved.cameBack(backAt(11, frozen)).resolvedAt).toBeNull();

    const behind = T(-30);
    const late = comesBack()
      .cameBack(backAt(12, behind))
      .resolve(behind, T(11));

    expect(late.resolvedAt).toBeNull();
  });

  it('keeps a later end while resolved, without an event, so a comeback from before it leaves it resolved', () => {
    const resolved = comesBack().cameBack(backAt(0)).resolve(T(10), T(10));
    resolved.pullEvents();

    const endedLater = resolved.resolve(T(30), T(30));

    expect(endedLater.causeEndedAt).toEqual(T(30));
    expect(endedLater.resolvedAt).toEqual(T(10));
    expect(kindsOf(endedLater)).toEqual([]);
    expect(endedLater.resolve(T(31), T(20))).toBe(endedLater);
    expect(endedLater.cameBack(backAt(20))).toBe(endedLater);
  });

  it('is never resolved before it was raised, when the resolving clock lags the raising one', () => {
    const raised = comesBack()
      .resolve(T(1), T(0))
      .cameBack(backAt(5, T(50)));

    const resolved = raised.resolve(T(40), T(6));

    expect(resolved.resolvedAt).toEqual(T(50));
    expect(() =>
      Notice.rehydrate({
        id: resolved.id,
        workspaceId: resolved.workspaceId,
        teamId: resolved.teamId,
        addressee: resolved.addressee,
        form: resolved.form,
        subject: resolved.subject,
        link: resolved.link,
        externalLink: resolved.externalLink,
        wording: resolved.wording,
        autoResolve: resolved.autoResolve,
        causeSince: resolved.causeSince,
        causeEndedAt: resolved.causeEndedAt,
        createdAt: resolved.createdAt,
        resolvedAt: resolved.resolvedAt,
        version: resolved.version,
      }),
    ).not.toThrow();
  });

  it('stays as it is when a person resolves it', () => {
    const byPerson = aboutWorkspace(null).resolve(T(0), null);

    expect(byPerson.cameBack(backAt(30))).toBe(byPerson);
  });

  it('lets a person resolve it by hand when it does not resolve itself', () => {
    const at = new Date('2026-11-27T20:06:00.000Z');

    expect(aboutWorkspace(null).resolveByPerson(at).resolvedAt).toEqual(at);
  });
});
