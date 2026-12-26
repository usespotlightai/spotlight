import { FINGERPRINT, NOW } from '@replays/domain/replays.fake-spec';
import { searchWarningsOf } from '@replays/domain/services/search-warnings';
import type { SetHealth } from '@replays/domain/services/set-health';
import type { SetNoiseReading } from '@replays/domain/services/set-noise';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const CALIBRATION = ReplayId.of('replay_calibration');

const STANDARD = CalibrationStandard.of({});

const WARNING = CalibrationStandard.of({ refuses: false });

const noiseOf = (
  discordantTasks: number,
  pairedTasks = 20,
): SetNoiseReading => ({
  replayId: ReplayId.of('replay_noise'),
  fingerprint: FINGERPRINT,
  repeats: 2,
  perRepeat: [0.5, 0.5],
  spread: 0,
  flippedTasks: [],
  pairedTasks,
  discordantTasks,
  measuredAt: NOW,
  noisyInOneRepeat: false,
});

const healthOf = (part: Partial<SetHealth> = {}): SetHealth => ({
  noise: noiseOf(0),
  saturation: null,
  judge: null,
  checks: null,
  oracle: null,
  ...part,
});

describe('searchWarningsOf', () => {
  it('warns that nobody measured the noise yet', () => {
    expect(searchWarningsOf(healthOf({ noise: null }), STANDARD, null)).toEqual(
      [{ kind: 'noise-unmeasured' }],
    );
  });

  // DOP-72: one noise rule, A/A discordance read against its bar as calibration reads it.
  it('refuses only noise that misses the A/A bar clearly, not noise within sampling error of it', () => {
    expect(
      searchWarningsOf(healthOf({ noise: noiseOf(10) }), STANDARD, null),
    ).toEqual([
      {
        kind: 'noisy',
        discordantTasks: 10,
        pairedTasks: 20,
        maxDiscordance: 0.2,
      },
    ]);
    // 5 of 20 misses 20% within one standard error: a caveat, not a refusal.
    expect(
      searchWarningsOf(healthOf({ noise: noiseOf(5) }), STANDARD, null),
    ).toEqual([]);
    expect(
      searchWarningsOf(healthOf({ noise: noiseOf(2) }), STANDARD, null),
    ).toEqual([]);
  });

  it('leaves the noise of a station whose refusing calibration read A/A to that calibration', () => {
    expect(
      searchWarningsOf(healthOf({ noise: noiseOf(10) }), STANDARD, {
        count: 4,
        of: 18,
      }),
    ).toEqual([]);
    expect(
      searchWarningsOf(healthOf({ noise: null }), STANDARD, {
        count: 9,
        of: 18,
      }),
    ).toEqual([]);
  });

  it('reads the calibration’s own A/A pairs, not the set’s repeats, when calibration only warns', () => {
    // tp-a Implementation: 4 of 18 tasks disagreed, within error of the bar.
    expect(
      searchWarningsOf(healthOf({ noise: noiseOf(10) }), WARNING, {
        count: 4,
        of: 18,
      }),
    ).toEqual([]);
    expect(
      searchWarningsOf(healthOf({ noise: noiseOf(0) }), WARNING, {
        count: 9,
        of: 18,
      }),
    ).toEqual([
      {
        kind: 'noisy',
        discordantTasks: 9,
        pairedTasks: 18,
        maxDiscordance: 0.2,
      },
    ]);
  });

  it('reads a pooled reading’s A/A on its distinct tasks, not its pairs (DOP-78)', () => {
    const pooled = { count: 6, of: 20 };

    expect(
      searchWarningsOf(healthOf({ noise: null }), WARNING, pooled),
    ).toMatchObject([{ kind: 'noisy' }]);
    expect(
      searchWarningsOf(healthOf({ noise: null }), WARNING, {
        ...pooled,
        samples: 10,
      }),
    ).toEqual([]);
  });

  it('warns of a saturated set, an unstable judge, flaky checks and a set the answer leaves no room in', () => {
    expect(
      searchWarningsOf(
        healthOf({
          saturation: {
            replayId: CALIBRATION,
            rate: 0.97,
            interval: null,
            saturated: true,
            measuredAt: NOW,
          },
          judge: {
            replayId: CALIBRATION,
            compared: 10,
            agreed: 7,
            pending: 3,
            agreement: 0.7,
            unstable: true,
            unread: false,
            readAt: NOW,
            newer: null,
            earlierConfig: true,
            measuring: true,
          },
          checks: {
            replayId: CALIBRATION,
            rechecked: 10,
            pending: 0,
            flaky: [
              {
                taskId: TaskId.of('task_0'),
                original: RunId.of('original_0'),
                run: RunId.of('run_0'),
                first: 'passed',
                recheck: 'failed',
              },
            ],
          },
          oracle: {
            replayId: ReplayId.of('replay_oracle'),
            candidateId: CandidateId.of('candidate_oracle'),
            repeats: 1,
            state: 'finished',
            referenceReplayId: CALIBRATION,
            referenceState: 'finished',
            answered: 8,
            live: 0.9,
            withAnswer: 0.8,
            gain: {
              gain: -0.1,
              low: -0.3,
              high: 0.1,
              significance: 'within-noise',
              minGain: 0.05,
              tasks: 10,
            },
            roomToImprove: false,
          },
        }),
        STANDARD,
        null,
      ),
    ).toEqual([
      { kind: 'saturated', rate: 0.97 },
      {
        kind: 'judge-unstable',
        agreement: 0.7,
        compared: 10,
        readAt: NOW.toISOString(),
        newerAt: null,
        earlierConfig: true,
        measuring: true,
        pending: 3,
      },
      { kind: 'flaky-checks', flaky: 1, rechecked: 10 },
      {
        kind: 'no-headroom',
        gain: -0.1,
        low: -0.3,
        high: 0.1,
        answered: 8,
      },
    ]);
  });

  it('says nothing of a healthy set, or of checks still to come', () => {
    expect(
      searchWarningsOf(
        healthOf({
          saturation: {
            replayId: CALIBRATION,
            rate: 0.95,
            interval: null,
            saturated: false,
            measuredAt: NOW,
          },
          judge: {
            replayId: CALIBRATION,
            compared: 0,
            agreed: 0,
            pending: 4,
            agreement: null,
            unstable: false,
            unread: false,
            readAt: NOW,
            newer: null,
            earlierConfig: false,
            measuring: false,
          },
          checks: {
            replayId: CALIBRATION,
            rechecked: 4,
            pending: 0,
            flaky: [],
          },
        }),
        STANDARD,
        null,
      ),
    ).toEqual([]);
  });
});
