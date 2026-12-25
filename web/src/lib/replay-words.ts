import type {
  GainEstimateResponseDto,
  ReplayedCandidateResponseDto,
  ReplaySetHealthResponseDto,
} from '@/lib/api';
import { t } from '@/lib/i18n';
import { formatPercent } from '@/lib/percent';
import type { TooltipNote } from '@/lib/tooltip-note';

export type ReplayState = NonNullable<
  ReplayedCandidateResponseDto['replayState']
>;
export type GainSignificanceCode = GainEstimateResponseDto['significance'];

const STATES: Record<ReplayState, string> = {
  queued: t('stations.replayWords.queued'),
  running: t('stations.replayWords.running'),
  finished: t('stations.replayWords.finished'),
  stopped: t('stations.replayWords.stopped'),
  'ceiling-reached': t('stations.replayWords.ceilingReached'),
  paused: t('stations.replayWords.paused'),
};

const STATE_NOTES: Partial<Record<ReplayState, string>> = {
  queued: t('stations.replayWords.theReplayWaitsForA'),
  stopped: t('stations.replayWords.spotlightStoppedTheReplayNo'),
  'ceiling-reached': t('stations.replayWords.theReplayReachedItsCeiling'),
  paused: t('stations.replayWords.theCalibrationPausedAtIts'),
};

export const formatState = (state: ReplayState): string => STATES[state];

export type ReplayStopCause = NonNullable<
  ReplayedCandidateResponseDto['replayStoppedBecause']
>;

export const stateNote = (
  state: ReplayState,
  stoppedBecause: ReplayStopCause | null = null,
): string | null =>
  state === 'stopped' && stoppedBecause === 'judge-changed'
    ? t('stations.replayWords.theTeamsJudgeChangedNo')
    : (STATE_NOTES[state] ?? null);

const taskCount = (count: number): string =>
  t('stations.replayWords.taskCount', {
    count,
    tasks: count.toLocaleString(),
  });

const POINTS = 100;

const signedPoints = (share: number): string => {
  const points = Math.round(share * POINTS);

  return points > 0 ? `+${points}` : points < 0 ? `−${-points}` : '0';
};

const formatPoints = (share: number): string =>
  t('stations.replayWords.pts', { points: Math.round(share * POINTS) });

export const formatGain = (
  gain: Pick<GainEstimateResponseDto, 'gain'>,
): string =>
  t('stations.replayWords.gainPts', { gain: signedPoints(gain.gain) });

const GAIN_SIGNIFICANCES: Record<GainSignificanceCode, string> = {
  better: t('stations.replayWords.better'),
  worse: t('stations.replayWords.worse'),
  'within-noise': t('stations.replayWords.withinNoiseShort'),
};

export const formatGainSignificance = (
  significance: GainSignificanceCode,
): string => GAIN_SIGNIFICANCES[significance];

const formatMinGain = (minGain: number): string =>
  t('stations.replayWords.minimumGainPts', {
    points: Math.round(minGain * POINTS),
  });

const MIN_GAIN_LABEL = t('stations.replayWords.minimumRealGain');

const noiseReason = (gain: GainEstimateResponseDto): string =>
  gain.low < 0 && gain.high > 0
    ? t('stations.replayWords.itCouldBeChanceIts')
    : t('stations.replayWords.itCouldBeChanceIt');

const GAIN_TITLES: Record<GainSignificanceCode, string> = {
  better: t('stations.replayWords.betterThanLive'),
  worse: t('stations.replayWords.worseThanLive'),
  'within-noise': t('stations.replayWords.withinNoise'),
};

export const gainSignificanceNote = (
  gain: GainEstimateResponseDto,
): TooltipNote => ({
  title: GAIN_TITLES[gain.significance],
  body:
    gain.significance === 'better'
      ? t('stations.replayWords.theGainIsLikelyReal')
      : gain.significance === 'worse'
        ? t('stations.replayWords.theLossIsLikelyReal')
        : noiseReason(gain),
  rows: [
    [t('stations.replayWords.gain'), formatGain(gain)],
    [
      t('stations.replayWords.likelyRange'),
      t('stations.replayWords.lowToHighPts', {
        low: signedPoints(gain.low),
        high: signedPoints(gain.high),
      }),
    ],
    [MIN_GAIN_LABEL, formatMinGain(gain.minGain)],
    [t('stations.replayWords.tasksCompared'), taskCount(gain.tasks)],
  ],
});

const NOISE_UNMEASURED = t('stations.replayWords.notMeasured');

const NOISE_LABEL = t('stations.replayWords.noise');

export const formatHeldOutRuns = (runs: number): string =>
  t('stations.replayWords.ofHeldOutRuns', {
    count: runs,
    runs: runs.toLocaleString(),
  });

export type SetHealth = Pick<
  ReplaySetHealthResponseDto,
  'noise' | 'saturation' | 'judge' | 'checks' | 'oracle'
>;
type HealthKey = keyof SetHealth;
type HealthTone = 'good' | 'bad' | 'pending' | 'unknown';

export type HealthReading = {
  readonly key: HealthKey;
  readonly label: string;
  readonly text: string;
  readonly tone: HealthTone;
  readonly advice: string;
  readonly rows?: TooltipNote['rows'];
};

const NOT_CHECKED = t('stations.replayWords.notChecked');

const withPending = (said: string, pending: string | null): string =>
  pending === null ? said : `${said} ${pending}`;

const noiseReading = (
  noise: SetHealth['noise'],
  minGain: number,
): HealthReading => {
  const base = { key: 'noise', label: NOISE_LABEL } as const;

  if (!noise) {
    return {
      ...base,
      text: NOISE_UNMEASURED,
      tone: 'unknown',
      advice: t('stations.replayWords.theFirstBaselineOfThe'),
    };
  }

  const spread = formatPoints(noise.spread);
  const minimum = formatMinGain(minGain);
  const measured = t('stations.replayWords.theLiveConfigReplayedEach', {
    count: noise.repeats,
    spread,
  });

  return {
    ...base,
    text: spread,
    tone: noise.noisyInOneRepeat ? 'bad' : 'good',
    rows: [
      [t('stations.replayWords.repeats'), noise.repeats.toLocaleString()],
      [
        t('stations.replayWords.successPerRepeat'),
        noise.perRepeat.map(formatPercent).join(', '),
      ],
      [
        t('stations.replayWords.tasksThatFlipped'),
        taskCount(noise.flippedTasks.length),
      ],
      [MIN_GAIN_LABEL, minimum],
    ],
    advice: noise.noisyInOneRepeat
      ? t('stations.replayWords.measuredIfASearchReplays', {
          measured,
          minimum,
        })
      : t('stations.replayWords.measuredIfASearchReplaysEach', {
          measured,
          minimum,
        }),
  };
};

const MEASURED_WITH_ANSWER = t('stations.replayWords.ifTheSetsRunsWere');

const ANSWER_DEFINITION = t(
  'stations.replayWords.answerTheChangePeopleAccepted',
);

type OracleReading = NonNullable<SetHealth['oracle']>;

type ReferenceState = NonNullable<OracleReading['referenceState']>;

const LOST = {
  queued: false,
  running: false,
  finished: false,
  stopped: true,
  'ceiling-reached': true,
  paused: false,
  gone: true,
} satisfies Record<ReferenceState, boolean>;

const oracleLost = (oracle: OracleReading): boolean =>
  oracle.state === 'stopped' ||
  oracle.state === 'ceiling-reached' ||
  (oracle.referenceState !== null && LOST[oracle.referenceState]);

const liveRoomReading = (
  saturation: SetHealth['saturation'],
): Omit<HealthReading, 'key' | 'label'> => {
  if (!saturation) {
    return {
      text: NOISE_UNMEASURED,
      tone: 'unknown',
      advice: t('stations.replayWords.spotlightReplaysTheLiveConfigOver'),
    };
  }

  const rate = formatPercent(saturation.rate);

  return saturation.saturated
    ? {
        text: t('stations.replayWords.almostNone', { rate }),
        tone: 'bad',
        advice: t('stations.replayWords.theSetHasNoRoom', {
          measuredWithAnswer: MEASURED_WITH_ANSWER,
        }),
      }
    : {
        text: t('stations.replayWords.theLiveConfigSucceedsOn', { rate }),
        tone: 'good',
        advice: t('stations.replayWords.theSetHasRoomFor', {
          measuredWithAnswer: MEASURED_WITH_ANSWER,
        }),
      };
};

const roomReading = (
  saturation: SetHealth['saturation'],
  oracle: SetHealth['oracle'],
): HealthReading => {
  const base = {
    key: 'saturation',
    label: t('stations.replayWords.roomToImprove'),
  } as const;

  if (!oracle) {
    return { ...base, ...liveRoomReading(saturation) };
  }
  if (oracle.state === 'queued' || oracle.state === 'running') {
    return {
      ...base,
      text: t('stations.replayWords.measuringWithTheAnswer'),
      tone: 'pending',
      advice: t('stations.replayWords.spotlightReplaysTheLiveConfig', {
        answerDefinition: ANSWER_DEFINITION,
      }),
    };
  }
  if (oracleLost(oracle)) {
    return {
      ...base,
      text: t('stations.replayWords.couldntMeasureWithTheAnswer'),
      tone: 'unknown',
      advice: t('stations.replayWords.theReplayWithTheAnswer', {
        measuredWithAnswer: MEASURED_WITH_ANSWER,
      }),
    };
  }
  if (!oracle.gain || oracle.live === null || oracle.withAnswer === null) {
    return { ...base, ...liveRoomReading(saturation) };
  }

  if (oracle.roomToImprove === null) {
    return {
      ...base,
      text: t('stations.replayWords.tooFewRunsToTell', {
        count: oracle.answered,
        runs: oracle.answered.toLocaleString(),
      }),
      tone: 'unknown',
      advice: t('stations.replayWords.spotlightNeeds5RunsThat', {
        answerDefinition: ANSWER_DEFINITION,
      }),
    };
  }

  const rates = t('stations.replayWords.liveAndWithTheAnswer', {
    live: formatPercent(oracle.live),
    count: oracle.answered,
    runs: oracle.answered.toLocaleString(),
    withAnswer: formatPercent(oracle.withAnswer),
  });

  return oracle.roomToImprove
    ? {
        ...base,
        text: t('stations.replayWords.upToGainWithThe', {
          gain: formatGain(oracle.gain),
        }),
        tone: 'good',
        advice: t('stations.replayWords.ratesABetterConfigCan', {
          rates,
          answerDefinition: ANSWER_DEFINITION,
        }),
      }
    : {
        ...base,
        text: t('stations.replayWords.littleGainWithTheAnswer', {
          gain: formatGain(oracle.gain),
        }),
        tone: 'bad',
        advice: t('stations.replayWords.ratesEvenTheAnswerBarely', {
          rates,
          answerDefinition: ANSWER_DEFINITION,
        }),
      };
};

const judgeReading = (judge: SetHealth['judge']): HealthReading => {
  const base = {
    key: 'judge',
    label: t('stations.replayWords.judgeAgreeingWithItself'),
  } as const;

  if (!judge) {
    return {
      ...base,
      text: NOT_CHECKED,
      tone: 'unknown',
      advice: t('stations.replayWords.theFirstBaselineOfTheLive'),
    };
  }

  const pending =
    judge.pending === 0
      ? null
      : t('stations.replayWords.secondJudgingsToCome', {
          count: judge.pending,
          judgings: judge.pending.toLocaleString(),
        });

  if (judge.agreement === null) {
    return {
      ...base,
      text: t('stations.replayWords.judgingAgain'),
      tone: 'pending',
      advice: withPending(
        t('stations.replayWords.theJudgeIsJudgingEach'),
        pending,
      ),
    };
  }

  const text = t('stations.replayWords.sameVerdictOn', {
    agreement: formatPercent(judge.agreement),
    count: judge.compared,
    changes: judge.compared.toLocaleString(),
  });

  return judge.unstable
    ? {
        ...base,
        text,
        tone: 'bad',
        advice: withPending(
          t('stations.replayWords.theVerdictsArePartlyChance'),
          pending,
        ),
      }
    : {
        ...base,
        text,
        tone: 'good',
        advice: withPending(
          t('stations.replayWords.theVerdictsStayTheSame'),
          pending,
        ),
      };
};

const checksReading = (checks: SetHealth['checks']): HealthReading => {
  const base = {
    key: 'checks',
    label: t('stations.replayWords.flakyChecks'),
  } as const;

  if (!checks) {
    return {
      ...base,
      text: NOT_CHECKED,
      tone: 'unknown',
      advice: t('stations.replayWords.theFirstBaselineOfTheLiveConfig'),
    };
  }

  const pending =
    checks.pending === 0
      ? null
      : t('stations.replayWords.secondChecksToCome', {
          count: checks.pending,
          checks: checks.pending.toLocaleString(),
        });

  if (checks.rechecked === 0) {
    return {
      ...base,
      text: t('stations.replayWords.checkingAgain'),
      tone: 'pending',
      advice: withPending(
        t('stations.replayWords.spotlightIsCheckingEachChange'),
        pending,
      ),
    };
  }

  const rechecked = {
    count: checks.rechecked,
    changes: checks.rechecked.toLocaleString(),
  };

  return checks.flaky.length > 0
    ? {
        ...base,
        text: t('stations.replayWords.someFlipped', {
          flaky: checks.flaky.length,
          ...rechecked,
        }),
        tone: 'bad',
        advice: withPending(
          t('stations.replayWords.theCheckPassedOnceAnd'),
          pending,
        ),
      }
    : {
        ...base,
        text: t('stations.replayWords.noneFlipped', rechecked),
        tone: 'good',
        advice: withPending(
          t('stations.replayWords.theCheckGaveTheSame'),
          pending,
        ),
      };
};

export const healthReadingsOf = (
  health: SetHealth,
  minGain: number,
): HealthReading[] => [
  noiseReading(health.noise, minGain),
  roomReading(health.saturation, health.oracle),
  judgeReading(health.judge),
  checksReading(health.checks),
];
