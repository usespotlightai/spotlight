// How the station page says the last calibration that a person started ended, while configs, judges and searches go on.
//
//   a calibration reads; the config changes                              // → still read
//   a calibration stops short; the config changes; a search's seed reads // → still not read: that is another config
import { ReadStationRunningReplaysHandler } from '@replays/application/queries/handlers/read-station-running-replays.handler';
import { ReadStationRunningReplaysQuery } from '@replays/application/queries/read-station-running-replays.query';
import {
  accessFor,
  InMemoryChecks,
  PERSON,
} from '@replays/application/services/replays.fake-spec';
import { SEARCH_ID, STATION } from '@replays/domain/replays.fake-spec';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { CalibratedStation, SET } from './calibrations-in-memory';
import { noting, saying, seen, sequences } from './histories';

const STEPS = [
  'a calibration reads',
  'a calibration stops short',
  "a search's seed reads",
  'the config changes',
  'the config is back',
  'the judge changes',
  'the judge changes while a calibration runs',
] as const;

type Step = (typeof STEPS)[number];
type History = readonly Step[];

// The rule: what each step leaves of the last calibration that a person started, null before the first.
const outcomesOf = (history: History): readonly (string | null)[] => {
  let config = 1;
  let judge = 1;
  // The config and judge it ran under, or that it stopped as the judge changed.
  let last: string | null = null;
  const read = new Set<string>();

  return history.map((step) => {
    const under = `config ${config}, judge ${judge}`;

    switch (step) {
      case 'a calibration reads':
        read.add(under);
        last = under;
        break;
      case 'a calibration stops short':
        last = under;
        break;
      case "a search's seed reads":
        read.add(under);
        break;
      case 'the config changes':
        config = 2;
        break;
      case 'the config is back':
        config = 1;
        break;
      case 'the judge changes':
        judge = judge === 1 ? 2 : 1;
        break;
      case 'the judge changes while a calibration runs':
        judge = judge === 1 ? 2 : 1;
        last = 'judge-changed';
        break;
    }

    if (last === null || last === 'judge-changed') {
      return last;
    }

    return read.has(last) ? 'read' : 'unread';
  });
};

class Station extends CalibratedStation {
  private readonly page = new ReadStationRunningReplaysHandler(
    accessFor(this.memory, this.suppliers),
    this.memory.searchRepository,
    new InMemoryChecks([], this.memory.replays),
    this.memory.setRepository,
    this.calibrations,
    this.memory.replayRepository,
    this.memory.judgeSpendRepository,
    this.memory.replaySpendRepository,
    { of: async () => new Map() },
    { of: async () => null },
    { now: () => this.nextMinute(), sleep: async () => {} },
  );

  async takes(step: Step): Promise<void> {
    switch (step) {
      case 'a calibration reads':
        await this.runs((await this.calibration()).id);
        return;
      case 'a calibration stops short': {
        const { id } = await this.calibration();

        // One task, once.
        await this.runs(id, { runs: 1 });
        await this.stops(id);
        return;
      }
      case "a search's seed reads":
        await this.runs((await this.calibration(SET, SEARCH_ID)).id);
        return;
      case 'the config changes':
        this.live = { ...this.live, agent: 2 };
        return;
      case 'the config is back':
        this.live = { ...this.live, agent: 1 };
        return;
      case 'the judge changes':
        this.live = { ...this.live, judge: this.live.judge === 1 ? 2 : 1 };
        return;
      case 'the judge changes while a calibration runs': {
        const { id } = await this.calibration();

        await this.runs(id, { runs: 1 });
        this.live = { ...this.live, judge: this.live.judge === 1 ? 2 : 1 };
        await this.hearsJudgeChange();
        await this.told(await this.replay(id));
      }
    }
  }

  async says(): Promise<string | null> {
    const { lastCalibration } = await this.page.execute(
      new ReadStationRunningReplaysQuery(
        STATION.teamId.value,
        STATION.lineId.value,
        STATION.stationId.value,
        PERSON,
      ),
    );

    return lastCalibration?.outcome ?? null;
  }
}

oracleProperty({
  id: 'calibration-outcomes',
  law: {
    statement:
      "The station page says that the last calibration a person started read the station exactly when enough tasks were read, before it or since, of the station config it replayed and under the team's judge it was judged by. One that stopped because the judge changed says so instead, whatever was read. A later change of the config or the judge does not take back what it says, and what a calibration or a search reads of another config, or under another judge, does not count for it.",
    authority:
      "calibration-stop.ts: 'How a calibration a person started ended: with a reading, or short of one and why.' The handler spec 'says a calibration paused at its ceiling, then stopped short of a reading, and one that read too few tasks, and one whose runs read the station since it ended (R11-P3-16)'. The spec 'says the judge changed, also when the readings of the judge before are enough'. That a reading is of one config and one judge: calibration-resume.ts, 'its runs would mix with the new config's' and 'its verdicts would mix with the new judge's'. That readings of one config count together, also those from before it, is the code's own (DOP-77).",
    limits:
      'Twelve tasks that people accepted. A calibration reads them all twice, or one task once before a person stops it, so no number of short ones reads enough. One that ended at its ceiling or on its price is in plain tests. Growths, which the page also shows as the last calibration, are not covered. All within the week that the page shows an ended calibration.',
  },
  owns: [
    'src/contexts/replays/application/queries/handlers/read-station-running-replays.handler.ts#ReadStationRunningReplaysHandler.endedAt',
    'src/contexts/replays/application/services/replay-calibrations.service.ts#ReplayCalibrations.configStatusOf',
    'src/contexts/replays/domain/services/calibration-stop.ts#calibrationOutcomeOf',
  ],
  histories: sequences(STEPS, 4),
  label: (history) => history.join('; '),
  resolve: (history: History) => history,
  model: outcomesOf,
  driver: noting(async (history, observe) => {
    const station = new Station();
    const said: (string | null)[] = [];

    await station.memory.setRepository.add(SET);
    for (const step of history) {
      await station.takes(step);
      said.push(await station.says());
    }

    observe('said', said);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'said',
      'read when its own config and judge were read',
      seen(observations, 'said'),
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
      name: 'it says nothing',
      law: 'read when its own config and judge were read',
      history: { enumerated: 1 },
      corrupt: saying('said', []),
    },
  ],
});
