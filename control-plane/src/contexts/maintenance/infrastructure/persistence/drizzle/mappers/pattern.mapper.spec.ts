import { toPattern } from '@maintenance/infrastructure/persistence/drizzle/mappers/pattern.mapper';
import type {
  FixProofColumn,
  pattern,
  patternMember,
} from '@maintenance/infrastructure/persistence/drizzle/schemas/maintenance.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

type Row = typeof pattern.$inferSelect;
type MemberRow = typeof patternMember.$inferSelect & {
  readonly revert: boolean;
};

const SURFACED = new Date('2026-12-01T09:00:00.000Z');
const FIXING = new Date('2026-12-02T09:00:00.000Z');
const LATER = new Date('2026-12-03T09:00:00.000Z');

const MEMBER: MemberRow = {
  patternId: 'pattern_1',
  correctionId: 'corr_1',
  taskId: 'task_1',
  stationId: 'station_1',
  at: SURFACED,
  byAgent: false,
  revert: false,
};

const aRow = (over: Partial<Row> = {}): Row => ({
  id: 'pattern_1',
  workspaceId: 'ws_1',
  teamId: 'team_1',
  lineId: 'line_1',
  key: 'flaky-tests',
  summary: 'Tests are flaky.',
  type: 'codebase',
  source: 'corrections',
  detector: null,
  stationId: null,
  finding: null,
  settlingRuns: null,
  settlingTasks: null,
  settlingWaitingFor: null,
  state: 'fixing',
  routeKind: 'task',
  routeTaskId: 'task_9',
  routeMemoryId: null,
  routeRevisionId: null,
  routeRetirementId: null,
  surfacedAt: SURFACED,
  fixingSince: FIXING,
  searchClaimedAt: null,
  searchEndedAt: null,
  searchEndReason: null,
  searchEndForCanary: false,
  searchEndRetries: false,
  searchEndComparedOn: null,
  searchEndSeenTasks: null,
  searchEndHandOver: null,
  searchRefusedAt: null,
  searchRefusalReason: null,
  searchRefusalRetryAt: null,
  searchFailedAt: null,
  configFixMergedAt: null,
  configFixFiles: null,
  configFixUnappliedAt: null,
  configFixUnappliedParts: null,
  fixRevertedAt: null,
  fixRevertedBy: null,
  fixRevertReason: null,
  fixRevertedPullRequest: null,
  handedBackAt: null,
  handedBackBy: null,
  handBackReason: null,
  searchFixPullRequest: null,
  searchFixMergedAt: null,
  searchFixFingerprint: null,
  searchFixBasedOn: null,
  searchFixTakenAt: null,
  searchFixLiveSince: null,
  outsideChangeFingerprint: null,
  outsideChangeBasedOn: null,
  outsideChangeLiveSince: null,
  outsideChangeUntil: null,
  outsideChangePullRequest: null,
  outsideChangeSearchId: null,
  searchFixVerdict: null,
  searchFixBefore: null,
  canaryVerdict: null,
  searchBlock: null,
  searchPullRequest: null,
  dismissedBy: null,
  dismissedAt: null,
  dismissedUntil: null,
  dismissedReason: null,
  checkCommand: null,
  checkedAt: null,
  checkResults: null,
  checkCommits: null,
  concerns: null,
  fixProofs: [],
  filedCount: 1,
  mergedCount: 0,
  closedCount: 0,
  dismissedCount: 0,
  linkedTo: null,
  linkReason: null,
  linkedAt: null,
  separatedFrom: [],
  searchedWith: null,
  searchedStation: null,
  merges: [],
  version: 0,
  ...over,
});

const read = (over: Partial<Row>) => () => toPattern(aRow(over), [MEMBER]);

const rejection = (reason: string) =>
  new InconsistentStateError('pattern', reason);

const SURFACED_ROW = {
  state: 'surfaced',
  routeKind: null,
  routeTaskId: null,
  fixingSince: null,
} as const;

describe('toPattern', () => {
  it('reads a pattern fixed by a task, since when and after surfacing when', () => {
    const fixing = toPattern(aRow(), [MEMBER]);

    expect(fixing.state).toBe('fixing');
    expect(fixing.surfacedAt).toEqual(SURFACED);
    expect(fixing.fixingSince).toEqual(FIXING);
    expect(fixing.route?.kind).toBe('task');
  });

  it('rejects a dismissed pattern without a dismissal', () => {
    expect(read({ ...SURFACED_ROW, state: 'dismissed' })).toThrow(
      rejection('is dismissed without a dismissal, or the other way round'),
    );
  });

  it('keeps the task whose pull requests closed on a dismissed pattern, which goes nowhere', () => {
    const dismissed = read({
      state: 'dismissed',
      routeKind: null,
      routeTaskId: 'task_9',
      fixingSince: null,
      dismissedAt: FIXING,
      dismissedUntil: LATER,
      closedCount: 1,
    })();

    expect(dismissed.closedTask).toEqual(TaskId.of('task_9'));
    expect(dismissed.route).toBeNull();
  });

  it('rejects a dismissal while the pattern is not dismissed', () => {
    expect(
      read({ ...SURFACED_ROW, dismissedAt: SURFACED, dismissedUntil: LATER }),
    ).toThrow(
      rejection('is dismissed without a dismissal, or the other way round'),
    );
  });

  it('rejects a station search claim while the pattern does not wait for the team', () => {
    expect(read({ searchClaimedAt: LATER })).toThrow(
      rejection(
        'holds a station search claim while it does not wait for the team',
      ),
    );
  });

  it.each([
    ['apply', null],
    ['applied', LATER],
  ])(
    'reads that a pattern whose change was not seen taken in time waits to %s it',
    (waitsFor, searchFixTakenAt) => {
      expect(
        read({
          ...SURFACED_ROW,
          type: 'station',
          mergedCount: 1,
          searchEndedAt: LATER,
          searchEndReason: 'Not seen taken.',
          searchFixPullRequest: 'https://github.com/acme/config/pull/7',
          searchFixMergedAt: FIXING,
          searchFixFingerprint: 'config_fix',
          searchFixTakenAt,
        })().searchEnd?.waitsFor,
      ).toBe(waitsFor);
    },
  );

  it('rejects how a station search ended while the pattern does not wait for the team', () => {
    expect(
      read({ searchEndedAt: LATER, searchEndReason: 'No change found.' }),
    ).toThrow(
      rejection(
        'keeps how its station search ended while it does not wait for the team, or is not about a station config',
      ),
    );
  });

  it('rejects why a station refused its search while the pattern does not wait for the team', () => {
    expect(
      read({
        searchRefusedAt: LATER,
        searchRefusalReason: 'Search is off.',
        searchRefusalRetryAt: LATER,
      }),
    ).toThrow(
      rejection(
        'keeps why a station refused its search while it does not wait for the team, or is not about a station config',
      ),
    );
  });

  it.each([
    ['a checked config fix while filed', { state: 'filed', fixingSince: null }],
    ['an unapplied config fix while fixing', { configFixUnappliedAt: LATER }],
  ] as const)('rejects %s', (_, over) => {
    expect(read({ ...over, configFixMergedAt: FIXING })).toThrow(
      rejection(
        'checks a config fix while it is not fixing by a task, or keeps an unapplied one while it does not wait for the team',
      ),
    );
  });

  it('reads a pattern its search fixes once the config change merged, and none before', () => {
    const merged = toPattern(
      aRow({
        type: 'station',
        routeKind: 'search',
        routeTaskId: null,
        configFixMergedAt: FIXING,
        searchFixPullRequest: 'https://github.com/acme/config/pull/7',
        searchFixMergedAt: FIXING,
      }),
      [MEMBER],
    );
    const waiting = toPattern(
      aRow({
        type: 'station',
        routeKind: 'search',
        routeTaskId: null,
        fixingSince: null,
      }),
      [MEMBER],
    );

    expect(merged.fixingSince).toEqual(FIXING);
    expect(merged.configFix?.mergedAt).toEqual(FIXING);
    expect(merged.searchFix?.mergedAt).toEqual(FIXING);
    expect(waiting.awaitsConfigChange).toBe(true);
    expect(waiting.fixingSince).toBeNull();
  });

  it('reads the station its search began at, and none for a search from before Spotlight kept it', () => {
    const search = {
      state: 'fixing',
      route: 'search',
      fixingAt: null,
      filedTaskId: null,
    } as const;
    const kept = toPattern(
      aRow({ ...search, searchedStation: 'station_other' }),
      [MEMBER],
    );
    const old = toPattern(aRow(search), [MEMBER]);

    expect(kept.searchedStation.value).toBe('station_other');
    expect(old.keptSearchStation).toBeNull();
    expect(old.searchedStation).toEqual(old.mainStation);
  });

  it('rejects a checked config fix while a pattern waits for the config change of its search', () => {
    expect(
      read({
        routeKind: 'search',
        routeTaskId: null,
        fixingSince: null,
        configFixMergedAt: FIXING,
      }),
    ).toThrow(
      rejection(
        'checks a config fix while it is not fixing by a task, or keeps an unapplied one while it does not wait for the team',
      ),
    );
  });

  it('reads an unapplied config fix with its files and the parts the runs did not take', () => {
    const unapplied = toPattern(
      aRow({
        ...SURFACED_ROW,
        configFixMergedAt: FIXING,
        configFixFiles: ['skills/core/conventions/SKILL.md'],
        configFixUnappliedAt: LATER,
        configFixUnappliedParts: [{ kind: 'skill', key: 'conventions' }],
      }),
      [MEMBER],
    );

    expect(unapplied.configFix).toEqual({
      mergedAt: FIXING,
      files: ['skills/core/conventions/SKILL.md'],
      unappliedAt: LATER,
      unappliedParts: [{ kind: 'skill', key: 'conventions' }],
    });
  });

  it('rejects the files of a config fix it does not have', () => {
    expect(
      read({ configFixFiles: ['skills/core/conventions/SKILL.md'] }),
    ).toThrow(rejection('keeps the files of a config fix it does not have'));
  });

  it.each<[string, Partial<Row>]>([
    [
      'while the fix is still checked',
      {
        configFixMergedAt: FIXING,
        configFixFiles: ['skills/core/conventions/SKILL.md'],
      },
    ],
    [
      'without the files of the fix',
      {
        ...SURFACED_ROW,
        configFixMergedAt: FIXING,
        configFixUnappliedAt: LATER,
      },
    ],
  ])('rejects the parts the runs did not take %s', (_, over) => {
    expect(
      read({ ...over, configFixUnappliedParts: [{ kind: 'prompt' }] }),
    ).toThrow(
      rejection(
        'keeps a config fix without the files it changed, or names the parts the runs did not take without its files',
      ),
    );
  });

  it('knows when the fix was reverted, unless the pattern went back to the team at that same time', () => {
    const revertedAt = (at: Date) =>
      read({
        ...SURFACED_ROW,
        fixRevertedAt: at,
        fixRevertedBy: 'https://github.com/acme/app/pull/2',
      })().fixRevert;
    const before = new Date(SURFACED.getTime() - 1);

    expect(revertedAt(before)).toMatchObject({ at: before, madeAt: before });
    expect(revertedAt(SURFACED)).toMatchObject({ at: SURFACED, madeAt: null });
  });

  it('rejects how a fix was reverted while the pattern does not wait for the team', () => {
    expect(
      read({
        fixRevertedAt: LATER,
        fixRevertedBy: 'https://github.com/acme/app/pull/2',
      }),
    ).toThrow(
      rejection(
        'keeps how its fix was reverted while it does not wait for the team, or does not go to a task',
      ),
    );
  });

  it('rejects a route while the pattern is not filed, fixed or resolved', () => {
    expect(
      read({ ...SURFACED_ROW, routeKind: 'task', routeTaskId: 'task_9' }),
    ).toThrow(
      rejection('goes somewhere while it is not filed, fixed or resolved'),
    );
  });

  it('rejects a fixing time while the pattern is not fixed', () => {
    expect(read({ state: 'filed' })).toThrow(
      rejection('is being fixed since a time while it is not fixed'),
    );
  });

  it('rejects a surfacing time while the pattern still watches', () => {
    expect(read({ ...SURFACED_ROW, state: 'watching' })).toThrow(
      rejection('surfaced while it still watches'),
    );
  });

  it.each([
    ['surfaced', SURFACED_ROW],
    ['filed', { state: 'filed', fixingSince: null }],
    ['fixing', {}],
    ['resolved', { state: 'resolved' }],
  ] as const)('rejects a %s pattern that never surfaced', (_, over) => {
    expect(read({ ...over, surfacedAt: null })).toThrow(
      rejection('went past waiting for the team without surfacing'),
    );
  });

  it.each(['fixing', 'resolved'] as const)(
    'rejects a %s pattern without saying where',
    (state) => {
      expect(read({ state, routeKind: null, routeTaskId: null })).toThrow(
        rejection('is being fixed without saying where'),
      );
    },
  );

  it.each(['fixing', 'resolved'] as const)(
    'rejects a %s pattern fixed since no time',
    (state) => {
      expect(read({ state, fixingSince: null })).toThrow(
        rejection('is being fixed since no time'),
      );
    },
  );

  it('reads the verdicts on the fix of a pattern its task fixes', () => {
    const proof: FixProofColumn = {
      pullRequest: 'https://github.com/acme/api/pull/7',
      head: 'abc1234',
      kind: 'proved',
      tally: null,
      checkedCommit: null,
      changesConfig: false,
      at: LATER.toISOString(),
    };

    expect(read({ fixProofs: [proof] })().fixProofs).toEqual([
      {
        pullRequest: proof.pullRequest,
        head: proof.head,
        proof: {
          kind: 'proved',
          tally: null,
          checkedCommit: null,
          changesConfig: false,
        },
        at: LATER,
      },
    ]);
    expect(read({ fixProofs: [proof, proof] })).toThrow(
      rejection('keeps more than one verdict on a pull request'),
    );
    expect(read({ state: 'resolved', fixProofs: [proof] })).toThrow(
      rejection('keeps a verdict on its fix while no task fixes it'),
    );
    expect(
      read({ routeKind: 'search', routeTaskId: null, fixProofs: [proof] }),
    ).toThrow(rejection('keeps a verdict on its fix while no task fixes it'));
  });

  it('rejects a filed pattern without its task', () => {
    expect(
      read({
        state: 'filed',
        fixingSince: null,
        routeKind: 'search',
        routeTaskId: null,
      }),
    ).toThrow(rejection('is filed without its task'));
  });
});
