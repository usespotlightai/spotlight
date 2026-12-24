// What becomes of a calibration that paused at its ceiling, while its station and its team change around it.
//
//   the judge is removed; Spotlight looks; the ceiling is raised; the judge is back; Spotlight looks  // → resumed
//   the config changes; the config is back; a person starts one                                      // → still paused
import { ResumePausedCalibrations } from '@replays/application/services/resume-paused-calibrations.service';
import { JudgingHeldError } from '@replays/domain/exceptions/judging-held.error';
import { aSearch, BY } from '@replays/domain/replays.fake-spec';
import type { CalibrationPause } from '@replays/domain/services/calibration-resume';
import { Money } from '@replays/domain/value-objects/money.vo';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { CalibratedStation, SET, TRANSACTION } from './calibrations-in-memory';
import { noting, saying, seen } from './histories';

const STEPS = [
  'the judge is replaced',
  'the judge is removed',
  'the judge is back',
  'the config changes',
  'the config is back',
  'the ceiling is raised',
  'the ceiling is back',
  'a search starts',
  'the search ends',
  'the change of judge is heard',
  'Spotlight looks',
  'a person starts one',
] as const;

type Step = (typeof STEPS)[number];
type History = readonly Step[];

interface Around {
  readonly judge: 'its own' | 'another' | 'none';
  readonly config: 'its own' | 'another';
  readonly raised: boolean;
  readonly searching: boolean;
}

const START: Around = {
  judge: 'its own',
  config: 'its own',
  raised: false,
  searching: false,
};

const CHANGES: Partial<Record<Step, Partial<Around>>> = {
  'the judge is replaced': { judge: 'another' },
  'the judge is removed': { judge: 'none' },
  'the judge is back': { judge: 'its own' },
  'the config changes': { config: 'another' },
  'the config is back': { config: 'its own' },
  'the ceiling is raised': { raised: true },
  'the ceiling is back': { raised: false },
  'a search starts': { searching: true },
  'the search ends': { searching: false },
};

type Became =
  | 'paused'
  | 'resumed'
  | 'ended for its config'
  | 'ended for its judge';

interface Said {
  readonly calibration: Became;
  // What the station page says it waits for.
  readonly waitsFor: 'its ceiling' | 'the search' | null;
  // What a plan said right before a person started one, and what the start answered.
  readonly planned?: string;
  readonly answered?: string;
}

// The rule, written from the documents: what each step makes of the calibration, and what the station says after it.
const becomes = (step: Step, around: Around): Omit<Said, 'waitsFor'> => {
  const { judge, config, raised, searching } = around;
  const taken = (): Became => {
    if (config === 'another') {
      return 'ended for its config';
    }
    if (judge === 'another') {
      return 'ended for its judge';
    }

    return judge === 'its own' && raised && !searching ? 'resumed' : 'paused';
  };

  if (step === 'the change of judge is heard') {
    return {
      calibration: judge === 'another' ? 'ended for its judge' : 'paused',
    };
  }
  if (step === 'Spotlight looks') {
    return { calibration: taken() };
  }
  if (step !== 'a person starts one') {
    return { calibration: 'paused' };
  }

  const held = judge === 'none' ? 'judging-held' : null;
  const refused = held ?? (searching ? 'searching' : null);

  if (refused !== null) {
    return { calibration: 'paused', planned: refused, answered: refused };
  }

  const calibration = taken();

  if (calibration === 'resumed') {
    return { calibration, planned: 'resumes', answered: 'resumed' };
  }
  if (calibration === 'paused') {
    return { calibration, planned: 'paused', answered: 'paused' };
  }

  // One started afresh: a run of its own config cost 0.50 USD, 24 of them more than 5 USD; one of the other costs 0.10 USD.
  const afresh = config === 'another' || raised;

  return {
    calibration,
    planned: afresh ? 'starts' : 'ceiling-too-low',
    answered: afresh ? 'started' : 'ceiling-too-low',
  };
};

const waitsForOf = (
  calibration: Became,
  { judge, config, raised, searching }: Around,
): Said['waitsFor'] => {
  if (calibration !== 'paused' || judge !== 'its own' || config !== 'its own') {
    return null;
  }
  if (!raised) {
    return 'its ceiling';
  }

  return searching ? 'the search' : null;
};

const changes = (around: Around, step: Step): boolean => {
  const now = { ...around, ...CHANGES[step] };

  return (
    CHANGES[step] === undefined ||
    now.judge !== around.judge ||
    now.config !== around.config ||
    now.raised !== around.raised ||
    now.searching !== around.searching
  );
};

// Every history in which each step changes something, up to the one that takes the calibration up or ends it.
const historiesFrom = (around: Around, most: number): readonly History[] =>
  most === 0
    ? []
    : STEPS.filter((step) => changes(around, step)).flatMap((step) => {
        const now = { ...around, ...CHANGES[step] };

        return [
          [step],
          ...(becomes(step, now).calibration === 'paused'
            ? historiesFrom(now, most - 1).map((rest) => [step, ...rest])
            : []),
        ];
      });

class Paused extends CalibratedStation {
  // Started under a ceiling of 5 USD at 0.10 USD a run, its runs cost 0.50 USD: it pauses with 10 of its 24 runs judged.
  async pause(): Promise<ReplayId> {
    this.writes(5);
    this.memory.liveRunsOfConfig = {
      onConfig: 20,
      onOtherConfigs: 0,
      latestCosts: Array.from({ length: 20 }, () => Money.of(0.1, 'USD')),
      newestAt: null,
    };

    const started = await this.calibrations.start(SET, BY);

    if (started.outcome !== 'started') {
      throw new Error(started.outcome);
    }

    await this.runs(started.replayId, { cost: 0.5 });

    return started.replayId;
  }

  async change(around: Around): Promise<void> {
    this.live = {
      agent: around.config === 'its own' ? 1 : 2,
      claims: 1,
      judge:
        around.judge === 'its own'
          ? 1
          : around.judge === 'another'
            ? 2
            : 'none',
    };
    this.writes(around.raised ? 50 : 5);
    if (around.searching) {
      await this.memory.searchRepository.add(aSearch({ set: SET }));
    } else {
      this.memory.searches.clear();
    }
  }

  async takes(step: Step): Promise<Pick<Said, 'planned' | 'answered'>> {
    const clock = { now: () => this.nextMinute(), sleep: async () => {} };

    if (step === 'the change of judge is heard') {
      await this.hearsJudgeChange();
    }
    if (step === 'Spotlight looks') {
      await new ResumePausedCalibrations(
        this.memory.replayRepository,
        this.memory.setRepository,
        this.calibrations,
        clock,
        TRANSACTION,
        partial<LoggerPort>({
          warn: (context: unknown) => {
            throw new Error(JSON.stringify(context));
          },
        }),
      ).processDue();
    }
    if (step !== 'a person starts one') {
      return {};
    }

    const planned = await this.calibrations.planOf(SET);

    return {
      planned:
        planned?.refusal?.outcome ?? (planned?.resumes ? 'resumes' : 'starts'),
      answered: await this.calibrations.start(SET, BY).then(
        ({ outcome }) => outcome,
        (error: unknown) => {
          if (error instanceof JudgingHeldError) {
            return 'judging-held';
          }
          throw error;
        },
      ),
    };
  }
}

const WAITS_FOR: Partial<Record<CalibrationPause['kind'], Said['waitsFor']>> = {
  ceiling: 'its ceiling',
  search: 'the search',
};

const becameOf = async (
  station: CalibratedStation,
  id: ReplayId,
): Promise<string> => {
  const replay = await station.replay(id);

  if (replay.isPaused) {
    return 'paused';
  }
  if (replay.isDispatching) {
    return 'resumed';
  }

  return replay.stoppedBecause === 'stale'
    ? 'ended for its config'
    : replay.stoppedBecause === 'judge-changed'
      ? 'ended for its judge'
      : replay.current;
};

oracleProperty({
  id: 'paused-calibrations',
  law: {
    statement:
      'A calibration paused at its ceiling stays paused until its budget allows the rest, and is then resumed at the next look or start. It ends, for that reason, once a look or a start finds another config at its station or another judge set for its team, or once the change of judge is heard. Under its own config, and with no other judge set, it waits while the team has no judge or a search measures the station. A start that is refused for either reason leaves it paused. The station page says that it waits for its ceiling exactly while its ceiling is too low, under its own config and judge, also during a search. Once its ceiling is high enough, the page says that it waits for the search, while one measures the station. A plan says what a start right after it does.',
    authority:
      "calibration-resume.ts: 'It stays valid only while the station's config and the team's judge are the ones it started under' and 'The team's judge now, set or not; null when the team has none', 'What a paused calibration waits for: its budget, also while a search measures the station, else that search; null when neither holds it back', with the specs 'ends it judge-changed once the team’s judge changed while it was paused, before anything else is weighed' and 'waits while judging is held, a search measures the station, or the line has no replay_check'. stop-replays-of-changed-judge.service.ts: 'Judging merely held, with no judge set, waits for the judge instead.' replay-calibrations.service.ts: 'a plan asks the same, so the two cannot disagree'.",
    limits:
      'One calibration of twelve tasks, under a ceiling that the line writes, with no run in flight and its judge unpriced. A ceiling sized from the search month, and its shares, are in plain tests. Where both the config and the judge changed, that a look or a start names the config is the order of the code. The histories end with the step that resumes or ends the calibration. Searches that a change of judge ends, and how often Spotlight looks, are not covered.',
  },
  owns: [
    'src/contexts/replays/application/services/replay-calibrations.service.ts#ReplayCalibrations.start',
    'src/contexts/replays/application/services/replay-calibrations.service.ts#ReplayCalibrations.planOf',
    'src/contexts/replays/application/services/replay-calibrations.service.ts#ReplayCalibrations.pauseOf',
    'src/contexts/replays/application/services/replay-calibrations.service.ts#ReplayCalibrations.takeUp',
    'src/contexts/replays/application/services/replay-calibrations.service.ts#ReplayCalibrations.resumeOf',
    'src/contexts/replays/application/services/resume-paused-calibrations.service.ts#ResumePausedCalibrations.processDue',
    'src/contexts/replays/application/services/stop-replays-of-changed-judge.service.ts#StopReplaysOfChangedJudge.judgeChanged',
    'src/contexts/replays/domain/aggregates/replay.aggregate.ts#Replay.takenUp',
    'src/contexts/replays/domain/services/calibration-resume.ts#calibrationResumeOf',
    'src/contexts/replays/domain/services/calibration-resume.ts#calibrationPauseOf',
  ],
  histories: historiesFrom(START, 4),
  label: (history) => history.join('; '),
  resolve: (history: History) => history,
  model: (history) => {
    let around = START;

    return history.map((step): Said => {
      around = { ...around, ...CHANGES[step] };

      const became = becomes(step, around);

      return { ...became, waitsFor: waitsForOf(became.calibration, around) };
    });
  },
  driver: noting(async (history, observe) => {
    const station = new Paused();
    const id = await (async () => {
      await station.memory.setRepository.add(SET);

      return station.pause();
    })();
    const said: unknown[] = [];
    let around = START;

    for (const step of history) {
      around = { ...around, ...CHANGES[step] };
      await station.change(around);

      const told = await station.takes(step);
      const pause = await station.calibrations.pauseOf(SET);

      said.push({
        ...told,
        calibration: await becameOf(station, id),
        waitsFor: pause && (WAITS_FOR[pause.pause.kind] ?? pause.pause.kind),
      });
    }

    observe('said', said);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'said',
      'waits, resumes or ends as its budget, config and judge say',
      seen(observations, 'said'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'it says nothing',
      law: 'waits, resumes or ends as its budget, config and judge say',
      history: { enumerated: 0 },
      corrupt: saying('said', []),
    },
  ],
});
