import type {
  LinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import type { RunCountsPort } from '@maintenance/application/ports/run-counts.port';
import type {
  StationLiveConfig,
  StationLiveConfigsPort,
} from '@maintenance/application/ports/station-live-configs.port';
import type {
  StationRun,
  StationRunsPort,
} from '@maintenance/application/ports/station-runs.port';
import { OutsideChanges } from '@maintenance/application/services/outside-changes.service';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { memberOf } from '@maintenance/domain/aggregates/pattern.fake-spec';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const SEEN = new Date('2027-01-13T08:19:10.571Z');
const REFUSED = new Date('2027-01-14T09:22:00.000Z');
const APPLIED = new Date('2027-01-14T09:24:28.179Z');
const NOW = new Date('2027-01-14T10:00:00.000Z');
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const UNTIL = new Date(APPLIED.getTime() + 7 * DAY_MS);
const LINE = LineId.of('line_1');
const PULL_REQUEST = PullRequestUrl.of(
  'https://github.com/acme/config/pull/970',
);

// r11-c's CHANGELOG pattern: about the station config, refused for budget.
const refusedPattern = (id = 'pattern_changelog'): Pattern =>
  Pattern.ofCorrection({
    id: PatternId.of(id),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LINE,
    key: 'missing-changelog-entry',
    summary: 'The agent left out the CHANGELOG line under Unreleased.',
    type: 'station',
    member: memberOf('corr_1', 'task_1', SEEN),
    surfaces: true,
  })
    .joined(memberOf('corr_2', 'task_1', SEEN), true)
    .joined(memberOf('corr_3', 'task_2', SEEN), true)
    .claimedForSearch(REFUSED)
    .searchRefused(
      REFUSED,
      {
        reason: 'This search needs 139.00 USD.',
        retryAt: new Date(REFUSED.getTime() + 60 * 60 * 1000),
      },
      REFUSED,
      null,
    );

const SCHEDULED: StationLiveConfig = {
  runFingerprint: 'config_scheduled',
  change: {
    pullRequest: PULL_REQUEST,
    searchId: 'search_scheduled',
    liveSince: APPLIED,
    askedBy: [],
  },
  searchedBy: [],
};

const BY_HAND: StationLiveConfig = {
  runFingerprint: 'config_by_hand',
  change: null,
  searchedBy: [],
};

// A run's whole config, and the part its agent reads, without the judge.
const runOn = (
  agentFingerprint: string | null,
  beganAt = new Date(SEEN.getTime() - HOUR_MS),
  fingerprint = agentFingerprint,
): StationRun => ({
  runId: RunId.of(`run_${beganAt.getTime()}`),
  taskId: TaskId.of('task_2'),
  beganAt,
  fingerprint,
  agentFingerprint,
});

const following = (input: {
  pattern: Pattern;
  // The other patterns of the line.
  others?: readonly Pattern[];
  live: StationLiveConfig | null;
  evidence: StationRun | null;
  // Newest first, as the station's runs are read.
  since?: readonly StationRun[];
  // The station's runs before the change, since it a correction lag ago, and since a correction lag before it.
  runCounts?: readonly number[];
  now?: Date;
}) => {
  const saved: Pattern[] = [];
  const outside = new OutsideChanges(
    partial<PatternRepository>({
      ofLine: async () => [input.pattern, ...(input.others ?? [])],
      save: async (pattern) => {
        saved.push(pattern);
      },
    }),
    partial<LinesPort>({
      all: async () => [partial<MaintainedLine>({ id: LINE })],
    }),
    partial<StationLiveConfigsPort>({ liveConfig: async () => input.live }),
    partial<StationRunsPort>({
      between: async (_, read) =>
        read.until.getTime() === SEEN.getTime()
          ? input.evidence
            ? [input.evidence]
            : []
          : (input.since ?? []),
    }),
    partial<RunCountsPort>({
      atStation: async () => input.runCounts ?? [0, 0, 0],
    }),
    { now: () => input.now ?? NOW, sleep: async () => {} },
    { inTransaction: (work) => work() },
    partial<LoggerPort>({ warn: () => {} }),
  );

  return { outside, saved };
};

// The refused pattern, waiting on the scheduled search's change.
const waitingPattern = async (): Promise<Pattern> => {
  const { outside, saved } = following({
    pattern: refusedPattern(),
    live: SCHEDULED,
    evidence: runOn('config_found'),
  });

  await outside.lineChanged(LINE);

  const waiting = itemAt(saved, 0);

  if (!waiting) {
    throw new Error('the pattern did not wait on the change');
  }

  return waiting;
};

describe('following outside changes of a line (R11-P2-82)', () => {
  it('has a refused pattern wait a week at most on a scheduled search’s change, crediting its pull request', async () => {
    const waiting = await waitingPattern();

    expect(waiting.state).toBe('fixing');
    expect(waiting.searchRefusal).toBeNull();
    expect(waiting.searchesAutomatically(NOW)).toBe(false);
    expect(waiting.outsideFix).toEqual({
      fingerprint: 'config_scheduled',
      basedOn: 'config_found',
      liveSince: APPLIED,
      until: UNTIL,
      pullRequest: PULL_REQUEST,
      searchId: 'search_scheduled',
    });
  });

  it('dates a person’s change by the first run on it that no run on another config followed, else from now', async () => {
    const at = (hours: number) => new Date(SEEN.getTime() + hours * HOUR_MS);
    const dated = following({
      pattern: refusedPattern(),
      live: BY_HAND,
      evidence: runOn('config_found'),
      since: [
        runOn('config_by_hand', at(5)),
        runOn('config_by_hand', at(3)),
        runOn('config_found', at(2)),
        runOn('config_by_hand', at(1)),
      ],
    });
    const undated = following({
      pattern: refusedPattern(),
      live: BY_HAND,
      evidence: runOn('config_found'),
    });

    await dated.outside.lineChanged(LINE);
    await undated.outside.lineChanged(LINE);

    expect(dated.saved[0]?.outsideFix?.liveSince).toEqual(at(3));
    expect(undated.saved[0]?.outsideFix).toMatchObject({
      liveSince: NOW,
      pullRequest: null,
      searchId: null,
    });
  });

  it('takes no judge-only change, which leaves the run config as it was', async () => {
    const { outside, saved } = following({
      pattern: refusedPattern(),
      live: { ...SCHEDULED, runFingerprint: 'config_found' },
      evidence: runOn('config_found', undefined, 'config_found_old_judge'),
    });

    await outside.lineChanged(LINE);

    expect(saved).toEqual([]);
  });

  it('leaves a pattern after any merged change of its own searches, not only the newest', async () => {
    const pattern = refusedPattern();
    const { outside, saved } = following({
      pattern,
      live: {
        ...SCHEDULED,
        searchedBy: [pattern.searchAsk, PatternId.of('pattern_other')],
      },
      evidence: runOn('config_found'),
    });

    await outside.lineChanged(LINE);

    expect(saved).toEqual([]);
  });

  it('lets the search go ahead at once when the change is reverted, and once the week ends', async () => {
    const waiting = await waitingPattern();
    const reverted = following({
      pattern: waiting,
      live: { ...SCHEDULED, runFingerprint: 'config_found' },
      evidence: runOn('config_found'),
    });
    const ended = following({
      pattern: waiting,
      live: SCHEDULED,
      evidence: runOn('config_found'),
      now: UNTIL,
    });
    const meanwhile = following({
      pattern: waiting,
      live: SCHEDULED,
      evidence: runOn('config_found'),
      now: new Date(UNTIL.getTime() - HOUR_MS),
    });

    await reverted.outside.lineChanged(LINE);
    await ended.outside.lineChanged(LINE);
    await meanwhile.outside.lineChanged(LINE);

    expect(reverted.saved[0]?.state).toBe('surfaced');
    expect(reverted.saved[0]?.searchesAutomatically(NOW)).toBe(true);
    expect(ended.saved[0]?.state).toBe('surfaced');
    expect(meanwhile.saved).toEqual([]);
  });

  it('credits the change only once the runs on it show fewer corrections, not on quiet days', async () => {
    const waiting = await waitingPattern();
    const later = new Date(APPLIED.getTime() + 6 * DAY_MS);
    const measured = following({
      pattern: waiting,
      live: SCHEDULED,
      evidence: runOn('config_found'),
      runCounts: [6, 300, 400],
      now: later,
    });
    const quiet = following({
      pattern: waiting,
      live: SCHEDULED,
      evidence: runOn('config_found'),
      runCounts: [6, 3, 5],
      now: later,
    });

    await measured.outside.lineChanged(LINE);
    await quiet.outside.lineChanged(LINE);

    expect(measured.saved[0]?.state).toBe('resolved');
    expect(quiet.saved).toEqual([]);
  });

  it('leaves the pattern when the run config did not change since its evidence, or Spotlight cannot tell', async () => {
    for (const input of [
      { live: SCHEDULED, evidence: runOn('config_scheduled') },
      { live: SCHEDULED, evidence: runOn(null) },
      { live: SCHEDULED, evidence: null },
      { live: null, evidence: runOn('config_found') },
    ]) {
      const { outside, saved } = following({
        pattern: refusedPattern(),
        ...input,
      });

      await outside.lineChanged(LINE);

      expect(saved).toEqual([]);
    }
  });
});

describe('a change of a search aimed at one pattern of the station (R11-P1-102)', () => {
  // Search ca268b39 on r11-e asked for pattern f1392081 (Implementation calls bash), and its #1076 merged and was applied.
  const AIMED_PULL_REQUEST = PullRequestUrl.of(
    'https://github.com/acme/config/pull/1076',
  );
  const aimedAt = (askedBy: readonly PatternId[]): StationLiveConfig => ({
    runFingerprint: 'config_bash',
    change: {
      pullRequest: AIMED_PULL_REQUEST,
      searchId: 'search_bash',
      liveSince: APPLIED,
      askedBy,
    },
    searchedBy: askedBy,
  });
  const ASKER = 'pattern_bash';

  it('leaves another pattern of the station to its own search: only the aimed pattern watches the change', async () => {
    const asker = refusedPattern(ASKER);
    // db3a1af6: the hand-written API spec, refused at the same station.
    const other = refusedPattern('pattern_api_spec');
    const { outside, saved } = following({
      pattern: other,
      others: [asker],
      live: aimedAt([asker.id]),
      evidence: runOn('config_found'),
    });

    await outside.lineChanged(LINE);

    // Neither waits: the aimed one follows its own search's change, the other keeps its search's schedule.
    expect(saved).toEqual([]);
  });

  it('has a pattern linked to the aimed one, or the one that claims its pull request, wait on the change', async () => {
    const asker = refusedPattern(ASKER);
    const linked = refusedPattern('pattern_linked').linkedTo(
      asker,
      'Both call bash.',
      SEEN,
    );
    const linkedRun = following({
      pattern: linked,
      others: [asker],
      live: aimedAt([asker.id]),
      evidence: runOn('config_found'),
    });

    await linkedRun.outside.lineChanged(LINE);

    expect(linkedRun.saved[0]?.waitsOnOutsideChange).toBe(true);
    expect(linkedRun.saved[0]?.outsideFix?.searchId).toBe('search_bash');

    // Its search's asks unread, the pattern whose fix is the pull request is the aim.
    const claimer = partial<Pattern>({
      id: PatternId.of(ASKER),
      searchFix: {
        pullRequest: AIMED_PULL_REQUEST,
        mergedAt: APPLIED,
        basedOn: null,
        fingerprint: null,
        takenAt: APPLIED,
        liveSince: null,
        verdict: null,
      },
      link: null,
      searchedWith: null,
      takesOutsideChange: false,
      waitsOnOutsideChange: false,
    });
    const claimed = following({
      pattern: refusedPattern('pattern_linked').linkedTo(
        asker,
        'Both call bash.',
        SEEN,
      ),
      others: [claimer],
      live: aimedAt([]),
      evidence: runOn('config_found'),
    });
    const unrelated = following({
      pattern: refusedPattern('pattern_api_spec'),
      others: [claimer],
      live: aimedAt([]),
      evidence: runOn('config_found'),
    });

    await claimed.outside.lineChanged(LINE);
    await unrelated.outside.lineChanged(LINE);

    expect(claimed.saved[0]?.waitsOnOutsideChange).toBe(true);
    expect(unrelated.saved).toEqual([]);
  });

  it('lets a pattern that waits on another pattern’s search’s change search at once, on the next sweep after deploy', async () => {
    // As db3a1af6 waits on #1076 since before R11-P1-102: taken while no aim was read.
    const { outside: before, saved: waited } = following({
      pattern: refusedPattern('pattern_api_spec'),
      live: aimedAt([]),
      evidence: runOn('config_found'),
    });

    await before.lineChanged(LINE);

    const waiting = itemAt(waited, 0);

    expect(waiting?.waitsOnOutsideChange).toBe(true);

    if (!waiting) {
      return;
    }

    const asker = refusedPattern(ASKER);
    const { outside, saved } = following({
      pattern: waiting,
      others: [asker],
      live: aimedAt([asker.id]),
      evidence: runOn('config_found'),
    });

    // The first sweep after the control plane starts.
    await outside.processDue();

    expect(saved[0]?.state).toBe('surfaced');
    expect(saved[0]?.searchesAutomatically(NOW)).toBe(true);
    expect(saved[0]?.outsideFix).toBeNull();
  });

  it('keeps a person’s change, which names no aim, holding every pattern of the station', async () => {
    const asker = refusedPattern(ASKER);
    const { outside, saved } = following({
      pattern: refusedPattern('pattern_api_spec'),
      others: [asker],
      live: { ...BY_HAND, searchedBy: [asker.id] },
      evidence: runOn('config_found'),
    });

    await outside.lineChanged(LINE);

    expect(saved[0]?.waitsOnOutsideChange).toBe(true);
  });
});
