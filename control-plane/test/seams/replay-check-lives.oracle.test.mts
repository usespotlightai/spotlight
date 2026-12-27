// From its start to its end, a check pays for its replay and its baseline once, and for nothing once it is over.
//
//   a person stops the check; its start is heard                       // → no replay starts
//   its replay ended; a newer check replaces it; its baseline is due   // → no baseline starts for it
//   its replay ended; the only baseline was stopped before it started  // → it waits, and one more is started
import type { ReplayCheck } from '@replays/domain/aggregates/replay-check.aggregate';
import { ReplayBaselineRequested } from '@replays/domain/events/replay-baseline-requested.event';
import { ReplayCheckStarted } from '@replays/domain/events/replay-check-started.event';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import { type CheckRequest, CheckedStation } from './replay-checks-in-memory';

const STEPS = [
  'the start of the first is heard',
  'the start of the second is heard',
  'the baseline that the first asked for is due',
  'the baseline that the second asked for is due',
  'the first asks for its baseline again',
  'the second asks for its baseline again',
  'a newer push starts a second check',
  'the second replaces the first',
  'a person stops the first',
  'a person stops the second',
  'the replay of the first ends',
  'the replay of the second ends',
  'the baseline ends',
  'a person stops the baseline alone',
  'the first change is pushed again',
  'the second change is pushed again',
  'the judge is removed',
  'the judge is set',
  'Spotlight looks for missing baselines',
] as const;

type Step = (typeof STEPS)[number];

type Replayed = 'none' | 'running' | 'ended' | 'stopped';

// The shortest way to a state, which the histories before it checked, and what happens there.
interface History {
  readonly way: readonly Step[];
  readonly there: readonly Step[];
}

interface Check {
  readonly replay: Replayed;
  // Whether the start of its replay asked for a baseline that nobody has dealt with yet.
  readonly asks: boolean;
  // Whether the job that looks for missing baselines noted that it has one, so it takes no other however late it asks.
  readonly found: boolean;
  readonly stopped: boolean;
  readonly replaced: boolean;
  // Whether a baseline it measured against was stopped by itself, so it waits for no other.
  readonly lost: boolean;
}

interface State {
  readonly checks: readonly [Check, Check | null];
  // The one baseline that may be measured against, and how many were started and paid for.
  readonly baseline: Exclude<Replayed, 'stopped'>;
  readonly baselines: number;
  readonly judge: boolean;
  // Whether a person's last stop was taken.
  readonly taken: boolean | null;
}

const WAITING: Check = {
  replay: 'none',
  asks: false,
  found: false,
  stopped: false,
  replaced: false,
  lost: false,
};

const START: State = {
  checks: [WAITING, null],
  baseline: 'none',
  baselines: 0,
  judge: true,
  taken: null,
};

const isOver = ({ stopped, replaced, replay }: Check): boolean =>
  stopped || replaced || replay === 'stopped';

const resultOf = (
  check: Check,
  baseline: State['baseline'],
): 'running' | 'passed' | 'undecided' =>
  isOver(check)
    ? 'undecided'
    : check.replay !== 'ended'
      ? 'running'
      : baseline === 'none'
        ? check.lost
          ? 'undecided'
          : 'running'
        : baseline === 'ended'
          ? 'passed'
          : 'running';

type At = 0 | 1;

const withCheck = (state: State, at: At, part: Partial<Check>): State => {
  const [first, second] = state.checks;

  return {
    ...state,
    checks:
      at === 0
        ? [{ ...first, ...part }, second]
        : [first, second && { ...second, ...part }],
  };
};

const replayStarts = (state: State, at: At): State => {
  const check = state.checks[at];

  return check && !isOver(check) && check.replay === 'none' && state.judge
    ? withCheck(state, at, {
        replay: 'running',
        asks: state.baseline === 'none',
      })
    : state;
};

const baselineStarts = (state: State): State => ({
  ...state,
  baseline: 'running',
  baselines: state.baselines + 1,
});

const baselineDue = (state: State, at: At): State => {
  const check = state.checks[at];

  if (!check?.asks) {
    return state;
  }

  const dealt = withCheck(state, at, { asks: false });

  // Without a judge none starts, and the job that looks for missing baselines starts one once there is a judge.
  return !isOver(check) &&
    !check.found &&
    state.baseline === 'none' &&
    state.judge
    ? baselineStarts(dealt)
    : dealt;
};

// A later push takes its place. One whose replay ended keeps the baseline that started for it.
const isReplaced = (state: State, at: At): State => {
  const check = state.checks[at];

  return check &&
    !isOver(check) &&
    (check.replay !== 'ended' || (state.baseline === 'none' && !check.lost))
    ? withCheck(state, at, {
        replaced: true,
        replay: check.replay === 'running' ? 'stopped' : check.replay,
      })
    : state;
};

const personStops = (state: State, at: At): State => {
  const check = state.checks[at];

  if (!check) {
    return state;
  }

  const measures = check.replay !== 'none' && state.baseline === 'running';
  const other = state.checks[at === 0 ? 1 : 0];
  const shared =
    other !== null &&
    other.replay !== 'none' &&
    resultOf(other, state.baseline) === 'running';
  const stopsBaseline = measures && !shared;
  const result = resultOf(check, state.baseline);

  if (
    check.stopped ||
    result === 'passed' ||
    (result === 'undecided' && !stopsBaseline)
  ) {
    return { ...state, taken: false };
  }

  return {
    ...withCheck(state, at, {
      stopped: true,
      replay: check.replay === 'running' ? 'stopped' : check.replay,
    }),
    baseline: stopsBaseline ? 'none' : state.baseline,
    taken: true,
  };
};

const loses = (check: Check): Check =>
  check.replay === 'none' ? check : { ...check, lost: true };

// Each check that waits for a baseline notes the one it has, or gets one.
const looksFor = (state: State, at: At): State => {
  const check = state.checks[at];

  if (!check || check.replay === 'none' || isOver(check)) {
    return state;
  }
  if (state.baseline !== 'none' || check.lost) {
    return withCheck(state, at, { found: true });
  }

  return state.judge && !check.found ? baselineStarts(state) : state;
};

const after = (state: State, step: Step): State => {
  const [first, second] = state.checks;

  switch (step) {
    case 'the start of the first is heard':
      return replayStarts(state, 0);
    case 'the start of the second is heard':
      return replayStarts(state, 1);
    case 'the baseline that the first asked for is due':
      return baselineDue(state, 0);
    case 'the baseline that the second asked for is due':
      return baselineDue(state, 1);
    // It was dealt with, and is heard once more.
    case 'the first asks for its baseline again':
    case 'the second asks for its baseline again':
      return state;
    case 'a newer push starts a second check':
      return second || !state.judge
        ? state
        : { ...state, checks: [first, WAITING] };
    case 'the second replaces the first':
      return second ? isReplaced(state, 0) : state;
    case 'a person stops the first':
      return personStops(state, 0);
    case 'a person stops the second':
      return personStops(state, 1);
    case 'the replay of the first ends':
      return first.replay === 'running'
        ? withCheck(state, 0, { replay: 'ended' })
        : state;
    case 'the replay of the second ends':
      return second?.replay === 'running'
        ? withCheck(state, 1, { replay: 'ended' })
        : state;
    case 'the baseline ends':
      return state.baseline === 'running'
        ? { ...state, baseline: 'ended' }
        : state;
    case 'a person stops the baseline alone':
      return state.baseline === 'running'
        ? {
            ...state,
            baseline: 'none',
            checks: [loses(first), second && loses(second)],
          }
        : state;
    // Its check answers, and replaces none.
    case 'the first change is pushed again':
    case 'the second change is pushed again':
      return state;
    case 'the judge is removed':
      return { ...state, judge: false };
    case 'the judge is set':
      return replayStarts(replayStarts({ ...state, judge: true }, 0), 1);
    case 'Spotlight looks for missing baselines':
      return looksFor(looksFor(state, 0), 1);
  }
};

// A push whose change has no check that answers it starts one more, which the oracle of starts follows; and without a judge every push is refused.
const startsAnother = (state: State, step: Step): boolean => {
  const at =
    step === 'the first change is pushed again'
      ? 0
      : step === 'the second change is pushed again'
        ? 1
        : null;

  if (at === null) {
    return false;
  }

  const check = state.checks[at];

  return (
    !state.judge ||
    check === null ||
    resultOf(check, state.baseline) === 'undecided' ||
    (at === 0 && state.checks[1] !== null && isReplaced(state, 0) !== state)
  );
};

// Checks that are over alike do nothing different any more.
const aliveOf = (check: Check | null) =>
  check && isOver(check)
    ? [check.stopped, check.asks, !check.stopped && check.replay !== 'none']
    : check;

const keyOf = ({ checks, baseline, judge }: State): string =>
  JSON.stringify([checks.map(aliveOf), baseline, judge]);

// The judge matters to what is yet to start, and nothing that waits for it ends meanwhile.
const matters = (state: State, step: Step): boolean =>
  state.judge
    ? step !== 'the judge is removed' ||
      state.checks.some(
        (each) =>
          each !== null &&
          !isOver(each) &&
          (each.replay === 'none' || state.baseline === 'none'),
      )
    : !step.endsWith(' ends');

// Every state that some steps lead to, by its shortest way: once with all the steps that change nothing there, one after the other, and once with each step that does.
const historiesFrom = (begun: State): readonly History[] => {
  const known = new Set([keyOf(begun)]);
  const ways: { readonly state: State; readonly way: readonly Step[] }[] = [
    { state: begun, way: [] },
  ];
  const histories: History[] = [];

  for (const { state, way } of ways) {
    const idle: Step[] = [];

    for (const step of STEPS.filter(
      (each) => matters(state, each) && !startsAnother(state, each),
    )) {
      const next = after(state, step);
      const key = keyOf(next);

      if (key === keyOf(state)) {
        idle.push(step);
        continue;
      }

      histories.push({ way, there: [step] });
      if (!known.has(key)) {
        known.add(key);
        ways.push({ state: next, way: [...way, step] });
      }
    }
    histories.push({ way, there: idle });
  }

  return histories;
};

interface Said {
  readonly results: readonly string[];
  readonly replays: readonly string[];
  readonly baselines: number;
  // Copies of the live config that are kept to replay.
  readonly configs: number;
  readonly taken: boolean | null;
}

class Lives extends CheckedStation {
  private again = 0;
  private readonly dealtWith = new Set<ReplayBaselineRequested>();

  constructor() {
    super(false, 1);
  }

  check(at: number): ReplayCheck | null {
    return [...this.checks.stored.values()][at] ?? null;
  }

  async pushes(at: number): Promise<void> {
    if (this.check(at) || !this.hasJudge) {
      return;
    }

    await this.pushed(at, {
      change: at === 0 ? 'A' : 'B',
      pullRequest: 1,
      key: `request-${at}`,
    });
    await this.writesDown(at);
  }

  private async pushed(at: number, request: CheckRequest): Promise<void> {
    this.comesToHead(request);
    await this.asks(at, request);
  }

  // Answered by the check that its change has.
  async pushesAgain(at: number): Promise<void> {
    const check = this.check(at);

    if (!check || !this.hasJudge) {
      return;
    }

    this.again += 1;
    const request = 10 + this.again;

    await this.pushed(request, {
      change: at === 0 ? 'A' : 'B',
      pullRequest: 1,
      key: `again-${this.again}`,
    });

    const answer = await this.writesDown(request);

    if (answer.outcome !== 'reused' || answer.id !== check.id.value) {
      throw new Error(`the push was answered ${JSON.stringify(answer)}`);
    }
  }

  stopsBaseline(): void {
    for (const replay of this.memory.replays.values()) {
      if (replay.baseline && replay.isDispatching) {
        this.memory.replays.set(replay.id.value, this.stopped(replay));
      }
    }
  }

  private startOf(at: number): ReplayCheckStarted | null {
    return (
      this.memory.events.find(
        (each): each is ReplayCheckStarted =>
          each instanceof ReplayCheckStarted &&
          each.checkId.value === this.check(at)?.id.value,
      ) ?? null
    );
  }

  async hearsStart(at: number): Promise<void> {
    const event = this.startOf(at);

    if (event) {
      await this.startHeard(event);
    }
  }

  async replaces(): Promise<void> {
    const event = this.startOf(1);

    if (event) {
      await this.replacementHeard(event);
    }
  }

  async dueBaseline(at: number): Promise<void> {
    const replayId = this.check(at)?.replayId?.value;

    for (const event of this.memory.events.slice()) {
      if (
        event instanceof ReplayBaselineRequested &&
        event.replayId.value === replayId &&
        !this.dealtWith.has(event)
      ) {
        this.dealtWith.add(event);
        await this.baselineRequestHeard(event);
      }
    }
  }

  async asksAgain(at: number): Promise<void> {
    const replayId = this.check(at)?.replayId?.value;

    for (const event of this.dealtWith) {
      if (event.replayId.value === replayId) {
        await this.baselineRequestHeard(event);
      }
    }
  }

  async stopsAt(at: number): Promise<boolean | null> {
    const check = this.check(at);

    return check ? this.stops(check) : null;
  }

  ends(at: number): void {
    const replayId = this.check(at)?.replayId?.value;

    this.finishes((each) => each.id.value === replayId);
  }

  async said(taken: boolean | null): Promise<Said> {
    const checks = [...this.checks.stored.values()];
    const results: string[] = [];

    for (const check of checks) {
      results.push(await this.resultOf(check));
    }

    return {
      results,
      replays: checks.map((each) => {
        const replay = this.memory.replays.get(each.replayId?.value ?? '');

        return replay
          ? replay.isDispatching
            ? 'running'
            : replay.wasStopped
              ? 'stopped'
              : 'ended'
          : 'none';
      }),
      baselines: [...this.memory.replays.values()].filter(
        (each) => each.baseline,
      ).length,
      configs: [...this.memory.candidates.values()].filter(
        (each) => each.kind === 'live',
      ).length,
      taken,
    };
  }
}

oracleProperty({
  id: 'replay-check-lives',
  law: {
    statement:
      'The replay of a check starts once: when its start is heard, or once the team has a judge again. It asks for a baseline if none may be measured against, and one baseline serves both checks. For a check that a person stopped, or that the check of a newer push replaced, neither starts any more, also when its own replay had ended before, and its copy of the live config goes. An earlier check that answers a push again replaces none. A request for a baseline that starts none, also for want of a judge, leaves no copy behind. A stop ends the replay of its check, and its baseline too unless the other check runs and measures against it; a check that passed, or has nothing left to stop, refuses it. A baseline that never came is started by the job that looks for it. Once that job noted that a check has a baseline, a request heard late starts no other, also when that one was stopped since; and a request heard again starts nothing. One that was stopped before the replay of a check started is not the baseline of that check, which waits for its own; one that is stopped later leaves it undecided, and no other is looked for. A check passes once its replay and the baseline ended.',
    authority:
      "The owner decided on 26 December 2026 that a check replaced before its baseline started ends instead, and that a stopped baseline does not count for a new check. replay-check.handlers.spec.ts: 'starts nothing for a check stopped before its replay exists', 'starts no baseline for a check stopped before the baseline it asked for exists, and keeps no config for it', 'ends a check superseded before its replay exists, and starts neither a replay nor a baseline for it, also once the judge is set', 'ends a check replaced after its replay ended and before its baseline started, and starts no baseline for it', 'starts a baseline for a check that finds only one stopped before it, and waits for it meanwhile', 'starts no other baseline for a check whose own was stopped', 'starts no second one once the one that started for the check was stopped', 'starts none while the one that the check found runs, and none once it decided', 'stops a running check’s replay and the baseline it started, leaving it undecided because someone asked, and records who', 'keeps a baseline another running check still measures against', 'lets the baseline of a superseded check go on once it started, for a later check to measure against', 'starts the baseline a check waits for when the one it wanted never came, then notes it found one' and 'lets only those who may plan stop a check, and refuses one that has ended'. replay-checks.controller.ts: 'A stopped check stays undecided, and is never a reason to keep a baseline running.'",
    limits:
      'Two checks of one pull request, each of another change, on one task that always passes, against a live config that never changes. Steps come one after another, each a minute later. A stop does not keep the baseline for a check whose own replay has not started, and a replaced check whose replay ended goes on with the baseline it has. A baseline that ended at its ceiling, instead of being stopped, is in no history. A push is left out where it starts a third check. The judge is removed only while something is yet to start, and no replay ends before it is set again. Each state is reached by one way only, the shortest, and two states count as the same if the model tells them apart by nothing that it expects to matter later: not by how many baselines were started before, nor by how a check that is over got there. So a fault that needs a longer way to the same state is missed. The start of a check and a request for a baseline may be heard again. A request heard after the baseline of its check was stopped, but before the job noted that baseline, still starts another, as before.',
  },
  owns: [
    'src/contexts/replays/application/services/stop-superseded-checks.service.ts#StopSupersededChecks.answersAgain',
    'src/contexts/replays/domain/aggregates/replay-check.aggregate.ts#ReplayCheck.replaced',
    'src/contexts/replays/domain/aggregates/replay-check.aggregate.ts#ReplayCheck.baselinesAmong',
    'src/contexts/replays/domain/aggregates/replay-check.aggregate.ts#ReplayCheck.wasReplacedAfter',
    'src/contexts/replays/application/services/start-check-replays.service.ts#StartCheckReplays.replayOf',
    'src/contexts/replays/application/services/start-check-replays.service.ts#StartCheckReplays.judgeChanged',
    'src/contexts/replays/application/services/start-wanted-baseline.service.ts#StartWantedBaseline.requested',
    'src/contexts/replays/application/services/ensure-check-baselines.service.ts#EnsureCheckBaselines.processDue',
    'src/contexts/replays/application/services/stop-superseded-checks.service.ts#StopSupersededChecks.started',
    'src/contexts/replays/application/commands/handlers/stop-replay-check.handler.ts#StopReplayCheckHandler.execute',
    'src/contexts/replays/domain/aggregates/replay-check.aggregate.ts#ReplayCheck.stop',
    'src/contexts/replays/domain/aggregates/replay-check.aggregate.ts#ReplayCheck.superseded',
    'src/contexts/replays/domain/aggregates/replay-check.aggregate.ts#ReplayCheck.wantsBaselineFor',
    'src/contexts/replays/domain/aggregates/replay-check.aggregate.ts#ReplayCheck.stillNeedsBaseline',
    'src/contexts/replays/domain/aggregates/replay-check.aggregate.ts#ReplayCheck.keepsRunning',
  ],
  histories: historiesFrom(START),
  label: ({ way, there }) => [...way, `then ${there.join(', ')}`].join('; '),
  model: ({ way, there }): readonly Said[] => {
    let state = way.reduce(after, START);

    return there.map((step) => {
      state = after({ ...state, taken: null }, step);

      const checks = state.checks.flatMap((each) => each ?? []);

      return {
        results: checks.map((each) => resultOf(each, state.baseline)),
        replays: checks.map((each) => each.replay),
        baselines: state.baselines,
        configs: state.baselines + checks.filter((each) => each.asks).length,
        taken: state.taken,
      };
    });
  },
  driver: noting(async ({ way, there }: History, observe) => {
    const station = new Lives();
    const said: Said[] = [];

    await station.pushes(0);

    for (const [at, step] of [...way, ...there].entries()) {
      let taken: boolean | null = null;

      station.minutePasses();

      switch (step) {
        case 'the start of the first is heard':
          await station.hearsStart(0);
          break;
        case 'the start of the second is heard':
          await station.hearsStart(1);
          break;
        case 'the baseline that the first asked for is due':
          await station.dueBaseline(0);
          break;
        case 'the baseline that the second asked for is due':
          await station.dueBaseline(1);
          break;
        case 'the first asks for its baseline again':
          await station.asksAgain(0);
          break;
        case 'the second asks for its baseline again':
          await station.asksAgain(1);
          break;
        case 'a newer push starts a second check':
          await station.pushes(1);
          break;
        case 'the second replaces the first':
          await station.replaces();
          break;
        case 'a person stops the first':
          taken = await station.stopsAt(0);
          break;
        case 'a person stops the second':
          taken = await station.stopsAt(1);
          break;
        case 'the replay of the first ends':
          station.ends(0);
          break;
        case 'the replay of the second ends':
          station.ends(1);
          break;
        case 'the baseline ends':
          station.finishes((each) => each.baseline);
          break;
        case 'a person stops the baseline alone':
          station.stopsBaseline();
          break;
        case 'the first change is pushed again':
          await station.pushesAgain(0);
          break;
        case 'the second change is pushed again':
          await station.pushesAgain(1);
          break;
        case 'the judge is removed':
          await station.judgeIs(false);
          break;
        case 'the judge is set':
          await station.judgeIs(true);
          break;
        case 'Spotlight looks for missing baselines':
          await station.looksForBaselines();
          break;
      }

      if (at >= way.length) {
        said.push(await station.said(taken));
      }
    }

    observe('said', said);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'said',
      'a check that is over pays for nothing more',
      seen(observations, 'said'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'a step fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is said',
      law: 'a check that is over pays for nothing more',
      history: { enumerated: 0 },
      corrupt: saying('said', null),
    },
  ],
});
