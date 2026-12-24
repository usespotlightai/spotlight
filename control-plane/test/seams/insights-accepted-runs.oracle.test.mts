// Which of a task's runs at a station had its work kept, as memory drafts and reviews read it.
//
//   accepted at 8, sent back at 9, accepted at 10  // → the run of 10, for all three
import { RunAcceptance } from '@insights/application/services/run-acceptance.service';
import { PersonAction } from '@insights/domain/value-objects/person-action.vo';
import {
  endedRecord,
  RunRecordsInMemory,
  StationFactsInMemory,
} from '@insights/runs.fake-spec';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen } from './histories';

const at = (hour: number): Date => new Date(Date.UTC(2026, 8, 30, hour));

// In the order they ran, numbered at their station.
const RUNS = {
  'accepted at 8': {
    place: 'task_1 station_1',
    hour: 8,
    number: 1,
    act: 'accepted',
    failed: false,
  },
  'sent back at 9': {
    place: 'task_1 station_1',
    hour: 9,
    number: 2,
    act: 'sent-back',
    failed: false,
  },
  'accepted at 10': {
    place: 'task_1 station_1',
    hour: 10,
    number: 3,
    act: 'accepted',
    failed: false,
  },
  'failed at 11': {
    place: 'task_1 station_1',
    hour: 11,
    number: 4,
    act: 'accepted',
    failed: true,
  },
  'elsewhere at 12': {
    place: 'task_1 station_2',
    hour: 12,
    number: 1,
    act: 'accepted',
    failed: false,
  },
  'another task at 13': {
    place: 'task_2 station_1',
    hour: 13,
    number: 1,
    act: null,
    failed: false,
  },
} as const;

type Name = keyof typeof RUNS;

const NAMES = [
  'accepted at 8',
  'sent back at 9',
  'accepted at 10',
  'failed at 11',
  'elsewhere at 12',
  'another task at 13',
] as const satisfies readonly Name[];

oracleProperty({
  id: 'insights-accepted-runs',
  law: {
    statement:
      'A run’s accepted change is the latest run of its task at its station whose work was kept, whichever run is asked about and in whatever order they were recorded. A failed run is never one. The facts of the task are brought up to date first. Its later runs are those of its task at its station with a higher number.',
    authority:
      "run-acceptance.service.spec.ts: 'names the latest accepted run of the same task at the same station as a run’s accepted change', 'never counts a run that failed as accepted, though a person accepted it', 'numbers each run among its task’s runs at its station', and 'lists each run’s later runs of its task at its station, not those of another station or task (R11-P1-76)'.",
    limits:
      'That the facts come first is from the comment in run-acceptance.service.ts. Not work kept by a merge or by a pass, which insights-run-verdicts covers.',
  },
  owns: [
    'src/contexts/insights/application/services/run-acceptance.service.ts#RunAcceptance.acceptedRuns',
    'src/contexts/insights/application/services/run-acceptance.service.ts#RunAcceptance.runNumbers',
    'src/contexts/insights/application/services/run-acceptance.service.ts#RunAcceptance.laterRuns',
    'src/contexts/insights/domain/value-objects/run-fact.vo.ts#RunFact.workKept',
    'src/contexts/insights/domain/value-objects/run-fact.vo.ts#RunFact.laterAtItsStationThan',
  ],
  histories: orders(NAMES),
  label: (names) => names.join(', ') || 'none',
  resolve: (names) => names,
  model: (names) => {
    const runs = NAMES.filter((each) => names.includes(each));
    const beside = (name: Name) =>
      runs.filter((each) => RUNS[each].place === RUNS[name].place);

    return runs.map((name) => {
      const kept = beside(name).filter(
        (each) => RUNS[each].act === 'accepted' && !RUNS[each].failed,
      );

      return {
        run: name,
        accepted: kept[kept.length - 1] ?? null,
        refreshed: true,
        number: RUNS[name].number,
        later: beside(name).filter((each) => RUNS[each].hour > RUNS[name].hour),
      };
    });
  },
  driver: noting(async (names, observe) => {
    const records = new RunRecordsInMemory();

    for (const name of names) {
      const { place, hour, number, act, failed } = RUNS[name];
      const [taskId, stationId] = place.split(' ');
      const ended = endedRecord(name, {
        taskId,
        stationId,
        endedAt: at(hour),
        runNumber: number,
        ending: failed ? 'failed' : 'completed',
      });

      await records.add(
        act === null
          ? ended
          : ended.recordAction(
              PersonAction.of(act, at(20), UserId.of('user_ada')),
            ),
      );
    }

    const refreshed = new Set<string>();
    const acceptance = new RunAcceptance(new StationFactsInMemory(records), {
      projectUnsettledAmong: async (runIds) => {
        runIds.forEach((each) => refreshed.add(each.value));
      },
    });
    // Asked twice of each, and of one it never heard of.
    const asked = [...names, ...names, 'unknown'];
    const accepted = await acceptance.acceptedRuns(asked);
    const numbers = await acceptance.runNumbers(asked);
    const later = await acceptance.laterRuns(asked);

    observe(
      'runs',
      NAMES.filter((each) => numbers.has(each)).map((name) => ({
        run: name,
        accepted: accepted.get(name) ?? null,
        refreshed: refreshed.has(name),
        number: numbers.get(name),
        later: NAMES.filter((each) => later.get(name)?.includes(each)),
      })),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'runs',
      'the latest kept at its station',
      seen(observations, 'runs'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is told',
      law: 'the latest kept at its station',
      history: { enumerated: 1 },
      corrupt: saying('runs', 'nothing'),
    },
  ],
});
