import type { LinesPort } from '@maintenance/application/ports/lines.port';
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
const LINE = LineId.of('line_1');
const PULL_REQUEST = PullRequestUrl.of(
  'https://github.com/acme/config/pull/970',
);

// r11-c's CHANGELOG pattern: about the station config, refused for budget.
const refusedPattern = (): Pattern =>
  Pattern.ofCorrection({
    id: PatternId.of('pattern_changelog'),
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
    );

const SCHEDULED: StationLiveConfig = {
  fingerprint: 'config_scheduled',
  change: {
    pullRequest: PULL_REQUEST,
    searchId: 'search_scheduled',
    askedBy: [],
    liveSince: APPLIED,
  },
};

const runOn = (
  fingerprint: string | null,
  beganAt = new Date(SEEN.getTime() - 60 * 60 * 1000),
): StationRun => ({
  runId: RunId.of(`run_${beganAt.getTime()}`),
  taskId: TaskId.of('task_2'),
  beganAt,
  fingerprint,
  agentFingerprint: fingerprint,
});

const following = (input: {
  pattern: Pattern;
  live: StationLiveConfig | null;
  evidence: StationRun | null;
  // Newest first, as the station's runs are read.
  since?: readonly StationRun[];
}) => {
  const saved: Pattern[] = [];
  const outside = new OutsideChanges(
    partial<PatternRepository>({
      ofLine: async () => [input.pattern],
      find: async () => input.pattern,
      save: async (pattern) => {
        saved.push(pattern);
      },
    }),
    partial<LinesPort>({ all: async () => [] }),
    partial<StationLiveConfigsPort>({ liveConfig: async () => input.live }),
    partial<StationRunsPort>({
      between: async (_, read) =>
        read.until.getTime() === SEEN.getTime()
          ? input.evidence
            ? [input.evidence]
            : []
          : (input.since ?? []),
    }),
    { now: () => NOW, sleep: async () => {} },
    { inTransaction: (work) => work() },
    partial<LoggerPort>({ warn: () => {} }),
  );

  return { outside, saved };
};

describe('following outside changes of a line (R11-P2-82)', () => {
  it('puts a refused pattern on watch once a scheduled search’s change is live, crediting its pull request', async () => {
    const { outside, saved } = following({
      pattern: refusedPattern(),
      live: SCHEDULED,
      evidence: runOn('config_found'),
    });

    await outside.lineChanged(LINE);

    expect(saved).toHaveLength(1);
    expect(saved[0]?.state).toBe('fixing');
    expect(saved[0]?.searchRefusal).toBeNull();
    expect(saved[0]?.outsideChange).toEqual({
      fingerprint: 'config_scheduled',
      basedOn: 'config_found',
      liveSince: APPLIED,
      pullRequest: PULL_REQUEST,
      searchId: 'search_scheduled',
    });
  });

  it('counts from when it looked for a person’s change, which no pull request names', async () => {
    const { outside, saved } = following({
      pattern: refusedPattern(),
      live: { fingerprint: 'config_by_hand', change: null },
      evidence: runOn('config_found'),
    });

    await outside.lineChanged(LINE);

    expect(saved[0]?.outsideChange).toEqual({
      fingerprint: 'config_by_hand',
      basedOn: 'config_found',
      liveSince: NOW,
      pullRequest: null,
      searchId: null,
    });
  });

  it('counts a person’s change from the first run on it that no run on another config followed', async () => {
    const at = (hours: number) =>
      new Date(SEEN.getTime() + hours * 60 * 60 * 1000);
    const { outside, saved } = following({
      pattern: refusedPattern(),
      live: { fingerprint: 'config_by_hand', change: null },
      evidence: runOn('config_found'),
      since: [
        runOn('config_by_hand', at(5)),
        runOn('config_by_hand', at(3)),
        runOn('config_found', at(2)),
        runOn('config_by_hand', at(1)),
      ],
    });

    await outside.lineChanged(LINE);

    expect(saved[0]?.outsideChange?.liveSince).toEqual(at(3));
  });

  it('leaves a pattern whose own search made the change, which follows that search', async () => {
    const pattern = refusedPattern();
    const { outside, saved } = following({
      pattern,
      live: {
        ...SCHEDULED,
        change: SCHEDULED.change && {
          ...SCHEDULED.change,
          askedBy: [pattern.searchAsk],
        },
      },
      evidence: runOn('config_found'),
    });

    await outside.lineChanged(LINE);

    expect(saved).toEqual([]);
  });

  it('leaves the pattern when the config did not change since its evidence, or Spotlight cannot tell', async () => {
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
