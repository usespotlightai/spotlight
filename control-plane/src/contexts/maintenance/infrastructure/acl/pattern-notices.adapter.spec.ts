import type { PatternNotice } from '@maintenance/application/ports/pattern-notices.port';
import type { SearchAgain } from '@maintenance/domain/events/pattern-searched-again.event';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { PatternNotices } from '@maintenance/infrastructure/acl/pattern-notices.adapter';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type {
  NoticeOf,
  NoticesPort,
} from '@work/application/ports/notices.port';
import { describe, expect, it } from 'vitest';

const PLACE = {
  patternId: PatternId.of('pattern_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
};

const SURFACED_AT = new Date('2026-12-01T09:00:00.000Z');

const noticed = async (
  surfaced: Omit<PatternNotice, 'toTeam' | 'at'>,
  toTeam = false,
): Promise<NoticeOf[]> => {
  const notice: PatternNotice = { ...surfaced, toTeam, at: SURFACED_AT };
  const created: NoticeOf[] = [];

  await new PatternNotices(
    partial<NoticesPort>({
      create: async (each) => {
        created.push(each);
      },
    }),
  ).surfaced(notice);

  return created;
};

describe('the notice of a surfaced pattern', () => {
  it('resolves itself once the team files or dismisses the pattern, so no person resolves it on opening', async () => {
    expect(
      await noticed({
        ...PLACE,
        summary: 'Agents forget the null check',
        evidence: { source: 'corrections', corrections: 3, tasks: 2 },
      }),
    ).toEqual([
      expect.objectContaining({
        form: 'pattern',
        subject: 'pattern pattern_1',
        link: 'insights?tab=patterns&pattern=pattern_1',
        autoResolve: true,
        linkLabel: 'Open the pattern',
        headline:
          'The agents keep being corrected for the same thing: Agents forget the null check',
        points: ['3 corrections', '2 tasks'],
      }),
    ]);
  });

  it('is shown again each time a pattern about how the team works surfaces, and only then', async () => {
    const bounce = {
      ...PLACE,
      summary: 'Review sent work from Implementation back on 3 tasks',
      evidence: {
        source: 'usage' as const,
        detector: 'hand-off-bounce' as const,
        proposal: null,
        headline: null,
        runs: 4,
        tasks: 3,
      },
    };

    expect(await noticed(bounce, true)).toEqual([
      expect.objectContaining({ cameBackAt: SURFACED_AT }),
    ]);
    expect(await noticed(bounce)).toEqual([
      expect.objectContaining({ cameBackAt: null }),
    ]);
  });

  it('resolves the notice of a settled pattern with when it settled, so that an earlier settling cannot close a pattern that came back', async () => {
    const resolved: Parameters<NoticesPort['resolve']>[0][] = [];

    await new PatternNotices(
      partial<NoticesPort>({
        resolve: async (each) => {
          resolved.push(each);
        },
      }),
    ).settled(PLACE.patternId, PLACE.teamId, SURFACED_AT);

    expect(resolved).toEqual([
      expect.objectContaining({
        subject: 'pattern pattern_1',
        endedAt: SURFACED_AT,
      }),
    ]);
  });

  it('says what a usage pattern found, not that people corrected anything', async () => {
    expect(
      await noticed({
        ...PLACE,
        summary:
          'Implementation costs $0.84 per successful run, 2.6× its baseline of $0.32',
        evidence: {
          source: 'usage',
          detector: 'cost-outlier',
          proposal: null,
          headline: null,
          runs: 10,
          tasks: 4,
        },
      }),
    ).toEqual([
      expect.objectContaining({
        headline:
          'The runs show a usage pattern: Implementation costs $0.84 per successful run, 2.6× its baseline of $0.32',
        points: ['Cost outlier', '10 runs', '4 tasks'],
      }),
    ]);
  });

  it('heads a usage pattern with the headline its finding writes', async () => {
    expect(
      await noticed({
        ...PLACE,
        summary:
          'Implementation costs $0.84 per successful run, 2.6× its baseline of $0.32',
        evidence: {
          source: 'usage',
          detector: 'cost-outlier',
          proposal: null,
          headline: 'Implementation runs cost 2.6 times their baseline',
          runs: 10,
          tasks: 4,
        },
      }),
    ).toEqual([
      expect.objectContaining({
        headline: 'Implementation runs cost 2.6 times their baseline',
      }),
    ]);
  });

  it('names the unused skill or tool detector so that it fits a pattern about a tool', async () => {
    expect(
      await noticed({
        ...PLACE,
        summary:
          'Implementation had the tool checks on 60 runs in a row, and none of them called it',
        evidence: {
          source: 'usage',
          detector: 'unused-skill',
          proposal: null,
          headline: null,
          runs: 60,
          tasks: 59,
        },
      }),
    ).toEqual([
      expect.objectContaining({
        points: ['Unused skill or tool', '60 runs', '59 tasks'],
      }),
    ]);
  });

  it('tells the team what to agree on when a usage pattern goes to the team', async () => {
    expect(
      await noticed({
        ...PLACE,
        summary:
          'Review sent work from Implementation back on 3 tasks in the last 14 days',
        evidence: {
          source: 'usage',
          detector: 'hand-off-bounce',
          proposal:
            'Agree on what work from Implementation must have before Review takes it',
          headline: null,
          runs: 4,
          tasks: 3,
        },
      }),
    ).toEqual([
      expect.objectContaining({
        points: [
          'Hand-off bounce',
          '4 runs',
          '3 tasks',
          'Agree on what work from Implementation must have before Review takes it',
        ],
      }),
    ]);
  });

  it('tells the team in a notice of its own why the station search of a pattern ended, and what it can do instead, with no count that can go stale', async () => {
    const searchEnded = async (stationName: string | null) => {
      const created: NoticeOf[] = [];

      await new PatternNotices(
        partial<NoticesPort>({
          create: async (each) => {
            created.push(each);
          },
        }),
      ).searchEnded({
        ...PLACE,
        stationName,
        reason:
          'Spotlight did not replay the candidate: the search reached its ceiling first.',
        at: new Date('2026-11-30T01:24:54.668Z'),
      });

      return created;
    };

    expect(await searchEnded('Implementation')).toEqual([
      expect.objectContaining({
        form: 'pattern',
        subject: 'pattern pattern_1 search ended 2026-11-30T01:24:54.668Z',
        link: 'insights?tab=patterns&pattern=pattern_1',
        autoResolve: false,
        headline:
          'The search of the Implementation station for a pattern ended without a config change',
        points: [
          'Spotlight did not replay the candidate: the search reached its ceiling first.',
          'Nothing fixes the pattern now. Change the station config by hand if it needs a fix, then dismiss the pattern.',
        ],
      }),
    ]);
    expect(await searchEnded(null)).toEqual([
      expect.objectContaining({
        headline:
          'The search of a station for a pattern ended without a config change',
      }),
    ]);
  });

  it('tells the team that Spotlight searches a pattern again after a verdict, and why (DOP-33)', async () => {
    const searchedAgain = async (why: SearchAgain) => {
      const created: NoticeOf[] = [];

      await new PatternNotices(
        partial<NoticesPort>({
          create: async (each) => {
            created.push(each);
          },
        }),
      ).searchedAgain({
        ...PLACE,
        stationName: 'Implementation',
        why,
        endedAt: new Date('2026-12-03T07:27:44.461Z'),
        at: new Date('2026-12-04T16:00:00.000Z'),
      });

      return created;
    };

    expect(
      await searchedAgain({
        kind: 'signal',
        from: 'success',
        to: 'judged-claim',
      }),
    ).toEqual([
      expect.objectContaining({
        form: 'pattern',
        subject: 'pattern pattern_1 searched again 2026-12-04T16:00:00.000Z',
        link: 'insights?tab=patterns&pattern=pattern_1',
        autoResolve: false,
        headline:
          'Spotlight searches the Implementation station again for a pattern left to the team',
        points: [
          'The search that ended on 2026-12-03 compared on how often the station’s runs succeed. Searches now compare on a judge’s mark of the pattern on each run, so its verdict no longer stands.',
          'Dismiss the pattern to stop it, or let the search run: its result comes as usual.',
        ],
      }),
    ]);
    expect(
      await searchedAgain({ kind: 'evidence', seen: 2, since: 3 }),
    ).toEqual([
      expect.objectContaining({
        points: [
          'Since the search that ended on 2026-12-03, the pattern showed on 3 new tasks at the station, against 2 tasks that search saw.',
          expect.any(String) as unknown,
        ],
      }),
    ]);
  });

  it('suggests reverting a config change the pattern came back more often after, and says Spotlight does not revert it (C1)', async () => {
    const created: NoticeOf[] = [];

    await new PatternNotices(
      partial<NoticesPort>({
        create: async (each) => {
          created.push(each);
        },
        allowsExternalLink: () => true,
      }),
    ).revertSuggested({
      ...PLACE,
      pullRequest: PullRequestUrl.of('https://github.com/acme/config/pull/7'),
      before: '1 in 100 runs',
      after: '9 in 100 runs',
      counts: 'pattern',
      afterDays: undefined,
      sinceTake: undefined,
    });

    expect(created).toEqual([
      expect.objectContaining({
        form: 'pattern',
        subject:
          'pattern pattern_1 change worse https://github.com/acme/config/pull/7',
        externalLink: {
          url: 'https://github.com/acme/config/pull/7',
          label: 'Open the config change',
        },
        headline: 'The config change in #7 looks worse: consider reverting it',
        points: [
          'The pattern came back 9 in 100 runs in the 28 days after the merge, against 1 in 100 runs in the 28 days before it.',
          'Spotlight opens a pull request that reverts a change it proposed, and never merges it by itself.',
          'Once reverted, the station does not try this config again against the same live config.',
        ],
      }),
    ]);
  });

  it('words the revert suggestion on the station’s corrected runs for a change whose pattern Spotlight cannot count per run (DOP-16, DOP-44)', async () => {
    const created: NoticeOf[] = [];

    await new PatternNotices(
      partial<NoticesPort>({
        create: async (each) => {
          created.push(each);
        },
        allowsExternalLink: () => true,
      }),
    ).revertSuggested({
      ...PLACE,
      pullRequest: PullRequestUrl.of('https://github.com/acme/config/pull/7'),
      before: '3 in 700 runs',
      after: '30 in 700 runs',
      counts: 'station-corrections',
      afterDays: undefined,
      sinceTake: undefined,
    });

    expect(created[0]?.points[0]).toBe(
      "Corrected runs at the station: 30 in 700 runs in the 28 days after the merge, against 3 in 700 runs in the 28 days before it. Spotlight cannot count this pattern on each run, as with a removed skill, so it watched the station's corrections instead. Another change at the station in those weeks may explain the rise: check before you revert it.",
    );
  });

  it('says how many days after the merge an early verdict read (DOP-23)', async () => {
    const created: NoticeOf[] = [];

    await new PatternNotices(
      partial<NoticesPort>({
        create: async (each) => {
          created.push(each);
        },
        allowsExternalLink: () => true,
      }),
    ).revertSuggested({
      ...PLACE,
      pullRequest: PullRequestUrl.of('https://github.com/acme/config/pull/7'),
      before: '1 in 100 runs',
      after: '30 in 40 runs',
      counts: 'pattern',
      afterDays: 1,
      sinceTake: undefined,
    });

    expect(created[0]?.points[0]).toBe(
      'The pattern came back 30 in 40 runs in the 1 day after the merge, against 1 in 100 runs in the 28 days before it.',
    );
  });

  it('counts since the station took the change when it took it on a later day than the merge', async () => {
    const created: NoticeOf[] = [];

    await new PatternNotices(
      partial<NoticesPort>({
        create: async (each) => {
          created.push(each);
        },
        allowsExternalLink: () => true,
      }),
    ).revertSuggested({
      ...PLACE,
      pullRequest: PullRequestUrl.of('https://github.com/acme/config/pull/7'),
      before: '1 in 100 runs',
      after: '30 in 40 runs',
      counts: 'pattern',
      afterDays: 10,
      sinceTake: true,
    });

    expect(created[0]?.points[0]).toBe(
      'The pattern came back 30 in 40 runs since the station took the change, against 1 in 100 runs in the 28 days before the merge.',
    );
  });

  it('tells the team in a notice of its own that a person reverted the fix of a pattern, why, and what it can do now', async () => {
    const fixReverted = async (reason: string | null, allowed = true) => {
      const created: NoticeOf[] = [];

      await new PatternNotices(
        partial<NoticesPort>({
          create: async (each) => {
            created.push(each);
          },
          allowsExternalLink: () => allowed,
        }),
      ).fixReverted({
        ...PLACE,
        revertedBy: PullRequestUrl.of('https://github.com/acme/api/pull/162'),
        reason,
        at: new Date('2026-12-02T03:34:50.000Z'),
      });

      return created;
    };

    expect(
      await fixReverted('Raising the timeout hides slow tests instead.'),
    ).toEqual([
      expect.objectContaining({
        form: 'pattern',
        subject: 'pattern pattern_1 fix reverted 2026-12-02T03:34:50.000Z',
        link: 'insights?tab=patterns&pattern=pattern_1',
        linkLabel: 'Open the pattern',
        externalLink: {
          url: 'https://github.com/acme/api/pull/162',
          label: 'Open the revert',
        },
        autoResolve: false,
        headline: 'The fix was reverted in #162',
        points: [
          'Raising the timeout hides slow tests instead.',
          'The pattern waits for the team again. File a new task, or dismiss the pattern.',
        ],
      }),
    ]);
    expect(await fixReverted(null, false)).toEqual([
      expect.objectContaining({
        externalLink: null,
        points: [
          'The revert does not say why.',
          'The pattern waits for the team again. File a new task, or dismiss the pattern.',
        ],
      }),
    ]);
  });

  it('resolves the notice of the revert that a pattern no longer waits because of, and no other', async () => {
    const resolved: unknown[] = [];

    await new PatternNotices(
      partial<NoticesPort>({
        resolve: async (each) => {
          resolved.push(each);
        },
      }),
    ).revertPassed(
      PLACE.patternId,
      PLACE.teamId,
      new Date('2026-12-02T03:34:50.000Z'),
    );

    expect(resolved).toEqual([
      {
        teamId: PLACE.teamId,
        form: 'pattern',
        subject: 'pattern pattern_1 fix reverted 2026-12-02T03:34:50.000Z',
        endedAt: null,
      },
    ]);
  });
});
