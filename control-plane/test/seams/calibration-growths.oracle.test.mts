// How a reading near its bar grows on the tasks of its set that it has not read, as searches ask for it.
//
//   a search asks; the growth pauses; a search asks   // → one growth, not two of the same tasks
//   a search asks; one task fails; a search asks      // → the search goes, with a caveat
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import { aSet, BY, NOW } from '@replays/domain/replays.fake-spec';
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
  'its ceiling is raised',
  'a person stops it',
  'a task joins the set',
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
    readonly state: 'running' | 'paused' | 'resumed';
  };
  // A person stopped a growth of it.
  readonly held: boolean;
}

// Ten tasks replayed twice: 13 of the 20 runs succeeded, near the bar of 70%.
const START: Reading = {
  tasks: 10,
  succeeded: 13,
  unread: 2,
  growths: 0,
  open: null,
  held: false,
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
  reading.growths < 2 &&
  reading.unread > 0;

const applies = (reading: Reading, step: Step): boolean => {
  const { open } = reading;

  switch (step) {
    case 'a search asks':
      return true;
    case 'the growth succeeds':
    case 'one task of it fails':
      return open !== null && open.state !== 'paused';
    case 'two tasks of it fail':
      return (
        open !== null && open.state !== 'paused' && open.tasks - open.read > 1
      );
    case 'the growth pauses':
      return open?.state === 'running' && open.tasks > 1;
    case 'its ceiling is raised':
      return open?.state === 'paused';
    case 'a person stops it':
      return open !== null;
    case 'a task joins the set':
      return reading.tasks + reading.unread < MOST_TASKS;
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
            open: { tasks: reading.unread, read: 0, state: 'running' },
          }
        : reading;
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
    case 'its ceiling is raised':
      return open
        ? { ...reading, open: { ...open, state: 'resumed' } }
        : reading;
    case 'a person stops it':
      return open ? { ...grownBy(reading, open.read, 0), held: true } : reading;
    case 'a task joins the set':
      return { ...reading, unread: reading.unread + 1 };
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
  // Whether the search that asked waits or goes.
  readonly search: 'waits' | 'goes' | 'refused' | null;
  // What the station page says of a growth paused at its ceiling.
  readonly page: 'paused at its ceiling, and searches wait' | null;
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
    search: !asks
      ? null
      : standing === 'off live'
        ? 'refused'
        : reading.open
          ? 'waits'
          : 'goes',
    page:
      reading.open?.state === 'paused'
        ? 'paused at its ceiling, and searches wait'
        : null,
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
        starts: started && (await this.replay(started)).originals.length,
        search: gate && GATES[gate.kind],
      };
    }
    if (step === 'a task joins the set') {
      this.set = joined(this.set);
      await this.memory.setRepository.save(this.set);
    } else if (open) {
      await this.goesOn(open, step);
    }

    return { starts: null, search: null };
  }

  async page(): Promise<string | null> {
    const pause = await this.calibrations.pauseOf(this.set);

    return (
      pause &&
      `paused at its ${pause.pause.kind}, and searches ${pause.holdsSearches ? 'wait' : 'go'}`
    );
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
    } else if (step === 'its ceiling is raised') {
      this.writes(growth.ceiling.amount * 10);
      await this.calibrations.takeUp(growth, this.set, BY);
      if (!(await this.replay(open)).isDispatching) {
        throw new Error('the growth did not resume');
      }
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
      'When a search asks for a reading near its bar, Spotlight replays the tasks of the set that the reading has not read, each twice, and the search waits. A reading has one growth at a time: while one runs or is paused at its ceiling, no other starts, and searches wait. The station page says so of a paused one. What a growth read counts with the reading, also when a person stops it. A reading grows at most twice, and never again once a person stopped a growth. When it can grow no more the search goes, unless the reading is off live.',
    authority:
      "replay-calibration.ts: 'Replays that grow one reading, at most: a figure still within its sampling error after them stays a caveat.' calibration-status.ts: 'A borderline reading waits while a replay of more of the set's tasks can grow it, then lets the search go with its caveat.' replay-calibration.ts: 'A growth paused at its ceiling waits for its budget and then goes on, so no other replays the same tasks beside it.' The specs 'replays the set’s tasks it did not read, each twice by the live config, and waits for them' and 'grows no more once a person stops a growth, and lets a search go with its caveat (R11-F18)'.",
    limits:
      'One reading of ten tasks whose success is near its bar, in a set of twelve to fourteen tasks that people accepted, under one config and a ceiling that the line writes. What the page says while a budget already allows the rest is in the oracle of paused calibrations. Which readings are near their bar is written by hand for these counts; the bar itself is in plain tests.',
  },
  owns: [
    'src/contexts/replays/application/services/replay-calibrations.service.ts#ReplayCalibrations.grow',
    'src/contexts/replays/application/services/replay-calibrations.service.ts#ReplayCalibrations.gateOf',
    'src/contexts/replays/application/services/replay-calibrations.service.ts#ReplayCalibrations.replayEnded',
    'src/contexts/replays/application/services/replay-calibrations.service.ts#ReplayCalibrations.pauseOf',
    'src/contexts/replays/domain/services/replay-calibration.ts#growthRunsOf',
    'src/contexts/replays/domain/services/replay-calibration.ts#growthHeld',
    'src/contexts/replays/domain/services/replay-calibration.ts#growthPaused',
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
        ...told,
        page: await station.page(),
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
