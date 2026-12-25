// How a reading near its bar grows on the tasks of its set that it has not read, as searches ask for it.
//
//   a search asks; the growth pauses; a search asks   // → one growth, and the search goes with a caveat
//   … the search starts; its ceiling is raised; the search ends; a search asks   // → the growth goes on, and the search waits
//   a search asks; one task fails; a search asks      // → the search goes, with a caveat
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { aSearch, aSet, BY, NOW } from '@replays/domain/replays.fake-spec';
import type { CalibrationStatus } from '@replays/domain/services/calibration-status';
import { referenced } from '@replays/domain/value-objects/accepted-reference.fake-spec';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { SetUsers } from '@replays/domain/value-objects/set-users.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { CalibratedStation } from './calibrations-in-memory';
import { noting, saying, seen } from './histories';

const STEPS = [
  'a search asks',
  'the growth succeeds',
  'one task of it fails',
  'two tasks of it fail',
  'the growth pauses',
  'the growth pauses while its last run is out',
  'its last run comes in',
  'its ceiling is raised',
  'a person stops it',
  'a task joins the set',
  'the search starts',
  'the search ends',
  'Spotlight looks',
  'a calibration of all tasks pauses',
  'a calibration of an older config pauses',
] as const;

type Step = (typeof STEPS)[number];
type History = readonly Step[];

const MOST_TASKS = 14;

// The reading, the tasks of its set that it has not read, and the growth that is open.
interface Reading {
  readonly tasks: number;
  readonly succeeded: number;
  readonly unread: number;
  readonly growths: number;
  readonly open: null | {
    readonly tasks: number;
    readonly read: number;
    readonly state: 'running' | 'paused' | 'paused, last run out' | 'resumed';
    // Its ceiling was raised while it could not go on yet.
    readonly raised: boolean;
  };
  // A person stopped a growth of it.
  readonly held: boolean;
  readonly searching: boolean;
  // A calibration of all the tasks is paused at its ceiling.
  readonly full: 'live config' | 'older config' | null;
}

// Ten tasks replayed twice: 13 of the 20 runs succeeded, near the bar of 70%.
const START: Reading = {
  tasks: 10,
  succeeded: 13,
  unread: 2,
  growths: 0,
  open: null,
  held: false,
  searching: false,
  full: null,
};

// By hand from the bar and its sampling error, one standard error by Wilson's interval on the tasks: of the readings
// that a history leaves, these miss the bar clearly.
const OFF_LIVE = ['13 of 24', '15 of 28'];

const standingOf = ({ tasks, succeeded }: Reading) =>
  succeeded / (2 * tasks) >= 0.7
    ? 'tracks live'
    : OFF_LIVE.includes(`${succeeded} of ${2 * tasks}`)
      ? 'off live'
      : 'near its bar';

const mayGrow = (reading: Reading): boolean =>
  standingOf(reading) === 'near its bar' &&
  !reading.held &&
  reading.full !== 'live config' &&
  reading.growths < 2 &&
  reading.unread > 0;

// Whether a search that asks waits for a growth, goes, or is refused.
const searchOf = (reading: Reading): 'waits' | 'goes' | 'refused' => {
  if (standingOf(reading) === 'off live') {
    return 'refused';
  }
  if (reading.open) {
    return reading.open.state === 'paused' && !reading.open.raised
      ? 'goes'
      : 'waits';
  }

  return mayGrow(reading) ? 'waits' : 'goes';
};

const isPaused = (state: NonNullable<Reading['open']>['state']): boolean =>
  state === 'paused' || state === 'paused, last run out';

// Spotlight takes a raised growth up as soon as nothing of it is out and no search holds the station.
const takenUp = (reading: Reading): Reading => {
  const { open } = reading;

  return open?.state === 'paused' && open.raised && !reading.searching
    ? { ...reading, open: { ...open, state: 'resumed', raised: false } }
    : reading;
};

const applies = (reading: Reading, step: Step): boolean => {
  const { open } = reading;

  switch (step) {
    case 'a search asks':
      return !reading.searching;
    case 'the growth succeeds':
    case 'one task of it fails':
      return open !== null && !isPaused(open.state);
    case 'two tasks of it fail':
      return (
        open !== null && !isPaused(open.state) && open.tasks - open.read > 1
      );
    case 'the growth pauses':
      return open?.state === 'running' && open.tasks > 1;
    case 'the growth pauses while its last run is out':
      return open?.state === 'running';
    case 'its last run comes in':
      return open?.state === 'paused, last run out';
    case 'its ceiling is raised':
      return open !== null && isPaused(open.state) && !open.raised;
    case 'a person stops it':
      return open !== null && open.state !== 'paused, last run out';
    case 'a task joins the set':
      return reading.tasks + reading.unread < MOST_TASKS;
    case 'the search starts':
      return !reading.searching && searchOf(reading) === 'goes';
    case 'the search ends':
      return reading.searching;
    case 'Spotlight looks':
      return open?.raised === true;
    case 'a calibration of all tasks pauses':
    case 'a calibration of an older config pauses':
      return !open && !reading.searching && !reading.full;
  }
};

const grownBy = (reading: Reading, tasks: number, failed: number): Reading => ({
  ...reading,
  tasks: reading.tasks + tasks,
  succeeded: reading.succeeded + 2 * (tasks - failed),
  unread: reading.unread - tasks,
  growths: reading.growths + 1,
  open: null,
});

const after = (reading: Reading, step: Step): Reading => {
  const { open } = reading;

  switch (step) {
    case 'a search asks':
      return !open && mayGrow(reading)
        ? {
            ...reading,
            open: {
              tasks: reading.unread,
              read: 0,
              state: 'running',
              raised: false,
            },
          }
        : takenUp(reading);
    case 'the growth succeeds':
      return open ? grownBy(reading, open.tasks, 0) : reading;
    case 'one task of it fails':
      return open ? grownBy(reading, open.tasks, 1) : reading;
    case 'two tasks of it fail':
      return open ? grownBy(reading, open.tasks, 2) : reading;
    case 'the growth pauses':
      return open
        ? { ...reading, open: { ...open, read: 1, state: 'paused' } }
        : reading;
    case 'the growth pauses while its last run is out':
      return open
        ? { ...reading, open: { ...open, state: 'paused, last run out' } }
        : reading;
    case 'its last run comes in':
      return open ? grownBy(reading, open.tasks, 0) : reading;
    case 'its ceiling is raised':
      return open
        ? takenUp({ ...reading, open: { ...open, raised: true } })
        : reading;
    case 'a person stops it':
      return open ? { ...grownBy(reading, open.read, 0), held: true } : reading;
    case 'a task joins the set':
      return { ...reading, unread: reading.unread + 1 };
    case 'the search starts':
      return { ...reading, searching: true };
    case 'the search ends':
      return { ...reading, searching: false };
    case 'Spotlight looks':
      return takenUp(reading);
    case 'a calibration of all tasks pauses':
      return { ...reading, full: 'live config' };
    case 'a calibration of an older config pauses':
      return { ...reading, full: 'older config' };
  }
};

const historiesFrom = (reading: Reading, most: number): readonly History[] =>
  most === 0
    ? []
    : STEPS.filter((step) => applies(reading, step)).flatMap((step) => [
        [step],
        ...historiesFrom(after(reading, step), most - 1).map((rest) => [
          step,
          ...rest,
        ]),
      ]);

interface Said {
  readonly runs: number;
  readonly succeeded: number;
  readonly standing: 'tracks live' | 'near its bar' | 'off live';
  // How many tasks the growth that an ask started replays, none when it started none.
  readonly starts: number | null;
  // The growth that is open, after the step.
  readonly growth: 'goes on' | 'paused' | null;
  // Whether the search that asked waits or goes.
  readonly search: 'waits' | 'goes' | 'refused' | null;
}

const saidOf = (before: Reading, step: Step): Said => {
  const reading = after(before, step);
  const asks = step === 'a search asks';
  const standing = standingOf(reading);

  return {
    runs: 2 * reading.tasks,
    succeeded: reading.succeeded,
    standing,
    starts: asks && !before.open && reading.open ? reading.open.tasks : null,
    growth:
      reading.open && (isPaused(reading.open.state) ? 'paused' : 'goes on'),
    search: asks ? searchOf(before) : null,
  };
};

const joined = (set: ReplaySet): ReplaySet =>
  set.refresh(
    referenced({
      add: [
        {
          runId: RunId.of(`original_${set.entries.length}`),
          taskId: TaskId.of(`task_${set.entries.length}`),
          stationId: set.station.stationId,
          unreplayableReason: null,
          reason: null,
          endedAt: NOW,
        },
      ],
      remove: [],
    }),
    NOW,
    SetUsers.none(),
  );

const STANDINGS: Partial<Record<CalibrationStatus['kind'], Said['standing']>> =
  {
    'tracks-live': 'tracks live',
    borderline: 'near its bar',
    'off-live': 'off live',
  };

const GATES = {
  calibrating: 'waits',
  go: 'goes',
  refused: 'refused',
} as const;

class Growing extends CalibratedStation {
  set = aSet(12);
  open: ReplayId | null = null;

  async read(): Promise<void> {
    this.writes(5);
    await this.memory.setRepository.add(this.set);

    const { id } = await this.calibration(aSet(10));

    // Three tasks fail twice, and a fourth once: its second run goes out eighth.
    await this.runs(id, {
      failing: ['original_0', 'original_1', 'original_2', 'original_3'],
      runs: 7,
    });
    await this.runs(id, {
      failing: ['original_0', 'original_1', 'original_2'],
    });
  }

  async takes(step: Step): Promise<Pick<Said, 'starts' | 'search'>> {
    const { open } = this;

    if (step === 'a search asks') {
      const status = await this.calibrations.statusOf(this.set);
      const gate = status && (await this.calibrations.gateOf(this.set, status));
      const started = await this.calibrations.grow(this.set);

      this.open = started ?? open;

      return {
        starts:
          started && open === null
            ? (await this.replay(started)).originals.length
            : null,
        search: gate && GATES[gate.kind],
      };
    }
    if (step === 'a task joins the set') {
      this.set = joined(this.set);
      await this.memory.setRepository.save(this.set);
    } else if (step === 'the search starts') {
      await this.memory.searchRepository.add(aSearch({ set: this.set }));
    } else if (step === 'the search ends') {
      this.memory.searches.clear();
    } else if (step === 'Spotlight looks') {
      await this.looks();
    } else if (step === 'a calibration of all tasks pauses') {
      await this.pausesInFull();
    } else if (step === 'a calibration of an older config pauses') {
      this.live = { ...this.live, agent: 2 };
      await this.pausesInFull();
      this.live = { ...this.live, agent: 1 };
    } else if (open) {
      await this.goesOn(open, step);
    }

    return { starts: null, search: null };
  }

  async growth(): Promise<Said['growth']> {
    if (this.open === null) {
      return null;
    }

    // As the turn that starts its next runs finds it: one whose ceiling does not hold another run pauses again.
    return (await this.replay(this.open)).ceilingReachedAt(NOW).isPaused
      ? 'paused'
      : 'goes on';
  }

  // Spotlight looks at the growth, as it does at each paused calibration.
  private async looks(): Promise<void> {
    const growth = this.open && (await this.replay(this.open));

    if (growth?.isPaused === true && growth.isResumable) {
      await this.calibrations.takeUp(growth, this.set, BY);
    }
  }

  // The ceiling that the station page asks for, which holds the rest and no more; plenty while the page asks for none.
  private async raiseOf(growth: Replay): Promise<number> {
    const asked = await this.calibrations.pauseOf(this.set);

    return asked?.pause.kind === 'ceiling' && asked.replayId.equals(growth.id)
      ? asked.pause.raiseTo.amount
      : growth.ceiling.amount * 10;
  }

  private async pausesInFull(): Promise<void> {
    const { id, ceiling } = await this.calibration(this.set);

    await this.runs(id, { cost: ceiling.amount / 2 });
    if (!(await this.replay(id)).isPaused) {
      throw new Error('the calibration did not pause');
    }
  }

  private async goesOn(open: ReplayId, step: Step): Promise<void> {
    const growth = await this.replay(open);
    const failing =
      step === 'two tasks of it fail'
        ? 2
        : step === 'one task of it fails'
          ? 1
          : 0;

    if (step === 'the growth pauses') {
      // Both runs of its first task cost all of the ceiling.
      await this.runs(open, { cost: growth.ceiling.amount / 2 });
      if (!(await this.replay(open)).isPaused) {
        throw new Error('the growth did not pause');
      }
    } else if (step === 'the growth pauses while its last run is out') {
      await this.lastRunOut(open);
      if (!(await this.replay(open)).isPaused) {
        throw new Error('the growth did not pause');
      }
    } else if (step === 'its last run comes in') {
      await this.comesIn(open);
      this.open = null;
    } else if (step === 'its ceiling is raised') {
      this.writes(await this.raiseOf(growth));
      await this.looks();
    } else {
      if (step === 'a person stops it') {
        await this.stops(open);
      } else {
        await this.runs(open, {
          cost: 0.01,
          failing: growth.originals
            .slice(growth.originals.length - failing)
            .map((each) => each.value),
        });
      }
      this.open = null;
    }
  }
}

oracleProperty({
  id: 'calibration-growths',
  law: {
    statement:
      'When a search asks for a reading near its bar, Spotlight replays the tasks of the set that the reading has not read, each twice, and the search waits. A reading has one growth at a time: while one runs or is paused at its ceiling, no other starts. None starts either while a calibration of all the tasks of the set is paused at its ceiling, unless that is one of an older config. A search goes past a paused growth only when that is stuck: it waits while a last run of the growth is out, and once its ceiling is raised, when the search that asks takes the growth up. While a search holds the station a growth stays paused, raised or not, so what the search goes by does not change. After that, the next look or the next search that asks takes a raised growth up. The raise that the station page asks for is enough: the growth then starts its next run. What a growth read counts with the reading once it ends, also when a person stops it. A reading grows at most twice, and never again once a person stopped a growth. When it can grow no more the search goes, unless the reading is off live: then it is refused.',
    authority:
      "replay-calibration.ts: 'Replays that grow one reading, at most: a figure still within its sampling error after them stays a caveat' and 'A calibration of the set paused at its ceiling, of all its tasks or a growth, still goes on once its budget allows, so no growth replays beside it. One of an older config or judge ends once Spotlight looks at it, so it holds none back.' calibration-status.ts: 'a calibration stuck at its ceiling may never go on, so the search does not wait behind it either'. The specs 'waits for a raised growth that nothing looked at yet, and takes it up rather than let the next search go', 'waits for a paused growth whose last run is still out, as it finishes without a raise', 'keeps a growth raised during a search paused, and the reading of the search as it is' and 'grows no more once a person stops a growth, and lets a search go with its caveat (R11-F18)'.",
    limits:
      'One reading of ten tasks whose success is near its bar, in a set of twelve to fourteen tasks that people accepted, under one judge and a ceiling that the line writes. A search holds the station from its start to its end and reads nothing itself. One that waits for new failing runs does not hold its station, so a raised growth resumes then and its reading can change; that is not covered. A person can stop a growth during a search, and what that growth read then counts at once. A stop while the last run is out is not covered. Judging that is still out, paid or held at the ceiling, is in plain tests; a judge session asked for before the ceiling was met can still end a growth that a search went past, and nothing here covers that. A calibration of all the tasks that is raised between the gate and the start of a search is not covered either. The judge is priced or unpriced as the station leaves it, and only the price of the runs is tried. A paused calibration of all the tasks stays paused to the end of the history, and one of an older judge is in a plain test. Which readings are off live is written by hand for these counts; the bar itself is in plain tests.',
  },
  owns: [
    'src/contexts/replays/application/services/replay-calibrations.service.ts#ReplayCalibrations.grow',
    'src/contexts/replays/application/services/replay-calibrations.service.ts#ReplayCalibrations.gateOf',
    'src/contexts/replays/application/services/replay-calibrations.service.ts#ReplayCalibrations.replayEnded',
    'src/contexts/replays/domain/services/replay-calibration.ts#growthRunsOf',
    'src/contexts/replays/domain/services/replay-calibration.ts#growthHeld',
    'src/contexts/replays/domain/services/replay-calibration.ts#holdsGrowth',
    'src/contexts/replays/domain/aggregates/replay.aggregate.ts#Replay.isStuck',
    'src/contexts/replays/domain/services/calibration-resume.ts#calibrationResumeOf',
  ],
  histories: historiesFrom(START, 6),
  label: (history) => history.join('; '),
  resolve: (history: History) => history,
  model: (history) => {
    let reading = START;

    return history.map((step) => {
      const said = saidOf(reading, step);

      reading = after(reading, step);

      return said;
    });
  },
  driver: noting(async (history, observe) => {
    const station = new Growing();
    const said: unknown[] = [];

    await station.read();
    for (const step of history) {
      const told = await station.takes(step);
      const status = await station.calibrations.statusOf(station.set);
      const figures =
        status && 'calibration' in status ? status.calibration.figures : null;

      said.push({
        runs: figures?.runs,
        succeeded: figures?.succeeded,
        standing: status && STANDINGS[status.kind],
        growth: await station.growth(),
        ...told,
      });
    }

    observe('said', said);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'said',
      'grows by one replay at a time, and lets the search go after',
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
      law: 'grows by one replay at a time, and lets the search go after',
      history: { enumerated: 0 },
      corrupt: saying('said', []),
    },
  ],
});
