import type {
  GainEstimateResponseDto,
  ReplayedCandidateResponseDto,
  ReplaySetHealthResponseDto,
} from '@/lib/api';
import { t } from '@/lib/i18n';
import {
  formatPercent,
  formatPercentAgainst,
  hundredthsAgainst,
} from '@/lib/percent';
import type { TooltipNote } from '@/lib/tooltip-note';

export type ReplayState = NonNullable<
  ReplayedCandidateResponseDto['replayState']
>;
export type GainSignificanceCode = GainEstimateResponseDto['significance'];

const STATES: Record<ReplayState, string> = {
  queued: t('stations.replayWords.state.queued'),
  running: t('stations.replayWords.state.running'),
  finished: t('stations.replayWords.state.finished'),
  stopped: t('stations.replayWords.state.stopped'),
  'ceiling-reached': t('stations.replayWords.state.ceilingReached'),
  paused: t('stations.replayWords.state.paused'),
};

const STATE_NOTES: Partial<Record<ReplayState, string>> = {
  queued: t('stations.replayWords.stateDescription.queued'),
  stopped: t('stations.replayWords.stateDescription.stopped'),
  'ceiling-reached': t('stations.replayWords.stateDescription.ceilingReached'),
  paused: t('stations.replayWords.stateDescription.paused'),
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
    ? t('stations.replayWords.stoppedJudgeChanged')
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

// The minimum gain counts for a loss as well.
const gainPoints = ({
  gain,
  minGain,
}: Pick<GainEstimateResponseDto, 'gain' | 'minGain'>): string => {
  const points = hundredthsAgainst(Math.abs(gain), minGain);

  return points === 0 ? '0' : `${gain > 0 ? '+' : '−'}${points}`;
};

export const formatGain = (
  gain: Pick<GainEstimateResponseDto, 'gain' | 'minGain'>,
): string => t('stations.replayWords.gainPoints', { gain: gainPoints(gain) });

const GAIN_SIGNIFICANCES: Record<GainSignificanceCode, string> = {
  better: t('stations.replayWords.significance.better'),
  worse: t('stations.replayWords.significance.worse'),
  'within-noise': t('stations.replayWords.significance.withinNoise'),
};

export const formatGainSignificance = (
  significance: GainSignificanceCode,
): string => GAIN_SIGNIFICANCES[significance];

const formatMinGain = (minGain: number): string =>
  t('stations.replayWords.minimumGainPoints', {
    points: hundredthsAgainst(minGain, minGain),
  });

const MIN_GAIN_LABEL = t('stations.replayWords.minimumRealGain');

const noiseReason = (gain: GainEstimateResponseDto): string =>
  gain.low < 0 && gain.high > 0
    ? t('stations.replayWords.significanceDescription.spansZero')
    : t('stations.replayWords.significanceDescription.belowMinimum');

const GAIN_TITLES: Record<GainSignificanceCode, string> = {
  better: t('stations.replayWords.significanceTitle.better'),
  worse: t('stations.replayWords.significanceTitle.worse'),
  'within-noise': t('stations.replayWords.significanceTitle.withinNoise'),
};

export const gainSignificanceNote = (
  gain: GainEstimateResponseDto,
): TooltipNote => ({
  title: GAIN_TITLES[gain.significance],
  body:
    gain.significance === 'better'
      ? t('stations.replayWords.significanceDescription.better')
      : gain.significance === 'worse'
        ? t('stations.replayWords.significanceDescription.worse')
        : noiseReason(gain),
  rows: [
    [t('stations.replayWords.gain'), formatGain(gain)],
    [
      t('stations.replayWords.likelyRange'),
      t('stations.replayWords.rangePoints', {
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
  t('stations.replayWords.heldOutRunCount', {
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
      advice: t('stations.replayWords.noiseNotMeasuredHint'),
    };
  }

  const spread = t('stations.replayWords.points', {
    points: hundredthsAgainst(noise.spread, minGain),
  });
  const minimum = formatMinGain(minGain);
  const measured = t('stations.replayWords.noiseMeasured', {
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
        t('stations.replayWords.flippedTasks'),
        taskCount(noise.flippedTasks.length),
      ],
      [MIN_GAIN_LABEL, minimum],
    ],
    advice: noise.noisyInOneRepeat
      ? t('stations.replayWords.noiseHidesGain', {
          measured,
          minimum,
        })
      : t('stations.replayWords.noiseAllowsGain', {
          measured,
          minimum,
        }),
  };
};

const MEASURED_WITH_ANSWER = t('stations.replayWords.measuredWithAnswerHint');

const ANSWER_DEFINITION = t('stations.replayWords.answerDefinition');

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
      advice: t('stations.replayWords.roomNotMeasuredHint'),
    };
  }

  const rate = formatPercent(saturation.rate);

  return saturation.saturated
    ? {
        text: t('stations.replayWords.roomAlmostNone', { rate }),
        tone: 'bad',
        advice: t('stations.replayWords.roomAlmostNoneHint', {
          measuredWithAnswer: MEASURED_WITH_ANSWER,
        }),
      }
    : {
        text: t('stations.replayWords.liveSuccessRate', { rate }),
        tone: 'good',
        advice: t('stations.replayWords.liveSuccessRateHint', {
          measuredWithAnswer: MEASURED_WITH_ANSWER,
        }),
      };
};

type AnswerReading = Omit<HealthReading, 'key' | 'label'> & {
  // The advice without the explanations that a tooltip has room for.
  note: string;
};

const explained = (note: string, explanation: string) => ({
  note,
  advice: t('stations.replayWords.noteExplained', { note, explanation }),
});

// What the replay with the answer says; null when it finished with nothing to compare.
export const answerReadingOf = (
  oracle: OracleReading,
): AnswerReading | null => {
  if (oracle.state === 'queued' || oracle.state === 'running') {
    return {
      text: t('stations.replayWords.measuringWithAnswer'),
      tone: 'pending',
      ...explained(
        t('stations.replayWords.measuringWithAnswerHint'),
        ANSWER_DEFINITION,
      ),
    };
  }
  if (oracleLost(oracle)) {
    return {
      text: t('stations.replayWords.answerMeasureError'),
      tone: 'unknown',
      ...explained(
        t('stations.replayWords.answerMeasureErrorHint'),
        MEASURED_WITH_ANSWER,
      ),
    };
  }
  if (!oracle.gain || oracle.live === null || oracle.withAnswer === null) {
    return null;
  }

  if (oracle.roomToImprove === null) {
    return {
      text: t('stations.replayWords.tooFewAnswers', {
        count: oracle.answered,
        runs: oracle.answered.toLocaleString(),
      }),
      tone: 'unknown',
      ...explained(
        t('stations.replayWords.tooFewAnswersHint'),
        ANSWER_DEFINITION,
      ),
    };
  }

  const rates = t('stations.replayWords.liveAndAnswerRates', {
    live: formatPercent(oracle.live),
    count: oracle.answered,
    runs: oracle.answered.toLocaleString(),
    withAnswer: formatPercent(oracle.withAnswer),
  });

  return oracle.roomToImprove
    ? {
        text: t('stations.replayWords.roomLarge', {
          gain: formatGain(oracle.gain),
        }),
        tone: 'good',
        note: rates,
        advice: t('stations.replayWords.roomLargeHint', {
          rates,
          answerDefinition: ANSWER_DEFINITION,
        }),
      }
    : {
        text: t('stations.replayWords.roomSmall', {
          gain: formatGain(oracle.gain),
        }),
        tone: 'bad',
        note: rates,
        advice: t('stations.replayWords.roomSmallHint', {
          rates,
          answerDefinition: ANSWER_DEFINITION,
        }),
      };
};

const roomReading = (
  saturation: SetHealth['saturation'],
  oracle: SetHealth['oracle'],
): HealthReading => {
  const { text, tone, advice } =
    (oracle && answerReadingOf(oracle)) ?? liveRoomReading(saturation);

  return {
    key: 'saturation',
    label: t('stations.replayWords.roomToImprove'),
    text,
    tone,
    advice,
  };
};

const judgeReading = (judge: SetHealth['judge']): HealthReading => {
  const base = {
    key: 'judge',
    label: t('stations.replayWords.judgeAgreement'),
  } as const;

  if (!judge) {
    return {
      ...base,
      text: NOT_CHECKED,
      tone: 'unknown',
      advice: t('stations.replayWords.judgeNotCheckedHint'),
    };
  }

  const pending =
    judge.pending === 0
      ? null
      : t('stations.replayWords.secondJudgingsPending', {
          count: judge.pending,
          judgings: judge.pending.toLocaleString(),
        });

  // The page shows what to do only beside a warning, and here a person has to act.
  if (judge.unread) {
    return {
      ...base,
      text: t('stations.replayWords.judgeUnread'),
      tone: 'bad',
      advice: t('stations.replayWords.judgeUnreadHint'),
    };
  }

  if (judge.agreement === null) {
    return {
      ...base,
      text: t('stations.replayWords.judgingAgain'),
      tone: 'pending',
      advice: withPending(t('stations.replayWords.judgingAgainHint'), pending),
    };
  }

  const text = t('stations.replayWords.judgeAgreementRate', {
    agreement: formatPercentAgainst(judge.agreement, judge.unstableBelow),
    count: judge.compared,
    changes: judge.compared.toLocaleString(),
  });

  return judge.unstable
    ? {
        ...base,
        text,
        tone: 'bad',
        advice: withPending(
          pending === null
            ? t('stations.replayWords.verdictsUnstableHint')
            : t('stations.replayWords.verdictsUnstableSoFar'),
          pending,
        ),
      }
    : {
        ...base,
        text,
        tone: 'good',
        advice: withPending(
          t('stations.replayWords.verdictsStableHint'),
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
      advice: t('stations.replayWords.checksNotCheckedHint'),
    };
  }

  const pending =
    checks.pending === 0
      ? null
      : t('stations.replayWords.secondChecksPending', {
          count: checks.pending,
          checks: checks.pending.toLocaleString(),
        });

  if (checks.rechecked === 0) {
    return {
      ...base,
      text: t('stations.replayWords.checkingAgain'),
      tone: 'pending',
      advice: withPending(t('stations.replayWords.checkingAgainHint'), pending),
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
        advice: withPending(t('stations.replayWords.someFlippedHint'), pending),
      }
    : {
        ...base,
        text: t('stations.replayWords.noneFlipped', rechecked),
        tone: 'good',
        advice: withPending(t('stations.replayWords.noneFlippedHint'), pending),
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
