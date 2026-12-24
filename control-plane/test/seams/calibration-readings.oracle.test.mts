// What a station's calibration reads, whatever order the ends of its replays are heard in, and however often.
//
//   a calibration ends; another ends; the newest unheard is heard; the oldest unheard is heard   // → both read, once each
//   a calibration ends; the config changes; the oldest unheard is heard; the config is back      // → read
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { aSet } from '@replays/domain/replays.fake-spec';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { CalibratedStation, SET } from './calibrations-in-memory';
import { noting, saying, seen } from './histories';

const STEPS = [
  'one of twelve tasks ends',
  'one of ten tasks ends, two of them failed',
  'the oldest unheard is heard',
  'the newest unheard is heard',
  'the first is heard again',
  'the config changes',
  'the config is back',
] as const;

type Step = (typeof STEPS)[number];
type History = readonly Step[];

interface Read {
  readonly runs: number;
  readonly succeeded: number;
}

interface Around {
  readonly config: 1 | 2;
  readonly ended: number;
  // Which of them, by the order they ended in.
  readonly unheard: readonly number[];
  // What the calibrations of each config read, together.
  readonly read: Readonly<Record<1 | 2, Read>>;
}

const START: Around = {
  config: 1,
  ended: 0,
  unheard: [],
  read: { 1: { runs: 0, succeeded: 0 }, 2: { runs: 0, succeeded: 0 } },
};

const applies = (around: Around, step: Step): boolean => {
  switch (step) {
    case 'one of twelve tasks ends':
    case 'one of ten tasks ends, two of them failed':
      return true;
    case 'the oldest unheard is heard':
      return around.unheard.length > 0;
    case 'the newest unheard is heard':
      return around.unheard.length > 1;
    case 'the first is heard again':
      return around.ended > 0 && !around.unheard.includes(0);
    case 'the config changes':
      return around.config === 1;
    case 'the config is back':
      return around.config === 2;
  }
};

const ending = (around: Around, runs: number, succeeded: number): Around => {
  const before = around.read[around.config];

  return {
    ...around,
    ended: around.ended + 1,
    unheard: [...around.unheard, around.ended],
    read: {
      ...around.read,
      [around.config]: {
        runs: before.runs + runs,
        succeeded: before.succeeded + succeeded,
      },
    },
  };
};

// Each task is replayed twice. That an end is heard, late or again, changes nothing that is read.
const after = (around: Around, step: Step): Around => {
  switch (step) {
    case 'one of twelve tasks ends':
      return ending(around, 24, 24);
    case 'one of ten tasks ends, two of them failed':
      return ending(around, 20, 16);
    case 'the oldest unheard is heard':
      return { ...around, unheard: around.unheard.slice(1) };
    case 'the newest unheard is heard':
      return { ...around, unheard: around.unheard.slice(0, -1) };
    case 'the first is heard again':
      return around;
    case 'the config changes':
      return { ...around, config: 2 };
    case 'the config is back':
      return { ...around, config: 1 };
  }
};

const historiesFrom = (around: Around, most: number): readonly History[] =>
  most === 0
    ? []
    : STEPS.filter((step) => applies(around, step)).flatMap((step) => [
        [step],
        ...historiesFrom(after(around, step), most - 1).map((rest) => [
          step,
          ...rest,
        ]),
      ]);

class Heard extends CalibratedStation {
  private readonly ended: Replay[] = [];
  private unheard: Replay[] = [];

  async takes(step: Step): Promise<void> {
    switch (step) {
      case 'one of twelve tasks ends':
        await this.ends(12, []);
        return;
      case 'one of ten tasks ends, two of them failed':
        await this.ends(10, ['original_0', 'original_1']);
        return;
      case 'the oldest unheard is heard':
        await this.hears(this.unheard[0]);
        return;
      case 'the newest unheard is heard':
        await this.hears(this.unheard[this.unheard.length - 1]);
        return;
      case 'the first is heard again':
        await this.told(this.ended[0]);
        return;
      case 'the config changes':
        this.live = { ...this.live, agent: 2 };
        return;
      case 'the config is back':
        this.live = { ...this.live, agent: 1 };
    }
  }

  async reads(): Promise<Read | null> {
    const status = await this.calibrations.statusOf(SET);

    if (!status || !('calibration' in status) || status.kind === 'stale') {
      return null;
    }

    const { runs, succeeded } = status.calibration.figures;

    return { runs, succeeded };
  }

  private async ends(tasks: number, failing: readonly string[]): Promise<void> {
    const { id } = await this.calibration(aSet(tasks));
    const ended = await this.runs(id, { failing, unheard: true });

    this.ended.push(ended);
    this.unheard.push(ended);
  }

  private async hears(replay: Replay): Promise<void> {
    await this.told(replay);
    this.unheard = this.unheard.filter((each) => each !== replay);
  }
}

oracleProperty({
  id: 'calibration-readings',
  law: {
    statement:
      "What the station's calibration reads is every calibration of its live config that ended on its set, together and each counted once. It is so from the moment that each ends, whatever order the ends are heard in, however late, and also when one is heard twice. What calibrations of another config read does not count, and counts again once that config is back.",
    authority:
      "replay-calibrations.service.ts: 'Every reading of a config on the set as it is, pooled, as of its newest replay'. That the reading does not depend on which ends were heard is the code's own: the status reads the replays that ended since the reading it keeps.",
    limits:
      'At most five calibrations, fewer than the six that are read together, each of the first ten or twelve tasks of one set that does not change and whose first runs people accepted. Their ends are heard one at a time. The sides and the pairs of a reading are in plain tests.',
  },
  owns: [
    'src/contexts/replays/application/services/replay-calibrations.service.ts#ReplayCalibrations.statusOf',
    'src/contexts/replays/application/services/replay-calibrations.service.ts#ReplayCalibrations.keyStatusOf',
    'src/contexts/replays/application/services/replay-calibrations.service.ts#ReplayCalibrations.replayEnded',
    'src/contexts/replays/domain/services/calibration-status.ts#calibrationFrom',
  ],
  histories: historiesFrom(START, 5),
  label: (history) => history.join('; '),
  resolve: (history: History) => history,
  model: (history) => {
    let around = START;

    return history.map((step): Read | null => {
      around = after(around, step);

      const read = around.read[around.config];

      return read.runs > 0 ? read : null;
    });
  },
  driver: noting(async (history, observe) => {
    const station = new Heard();
    const read: (Read | null)[] = [];

    await station.memory.setRepository.add(SET);
    for (const step of history) {
      await station.takes(step);
      read.push(await station.reads());
    }

    observe('read', read);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'read',
      'reads every calibration of the config once',
      seen(observations, 'read'),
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
      name: 'it reads nothing',
      law: 'reads every calibration of the config once',
      history: { enumerated: 0 },
      corrupt: saying('read', [null]),
    },
  ],
});
