// What two runners, the sweeper, people and its task do to a run, what the rules say becomes of it, and what does.
import { Run } from '@runs/domain/aggregates/run.aggregate';
import { claimer, orderedFor } from '@runs/domain/aggregates/run.fake-spec';
import { InvalidRunTransitionError } from '@runs/domain/exceptions/invalid-run-transition.error';
import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { HandoverReport } from '@runs/domain/value-objects/handover-report.vo';
import { Handover } from '@runs/domain/value-objects/handover.vo';
import { HarnessSession } from '@runs/domain/value-objects/harness-session.vo';
import { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// ---- The steps ----

const RUNNERS = ['a', 'b'] as const;

type Runner = (typeof RUNNERS)[number];

const DEEDS = [
  'claims',
  'renews',
  'starts',
  'gives it back',
  'gets no answer from its hooks',
  'times out',
  'asks a person',
  'completes',
  'fails',
  'hands over',
  'reports a failed turn',
] as const;

type Deed = (typeof DEEDS)[number];

// Seconds that pass. A lease lasts 60, and the first wait for hooks 5.
const WAITS = {
  '5 s pass': 5,
  '59 s pass': 59,
  '60 s pass': 60,
  '5 min pass': 300,
} as const;

type Wait = keyof typeof WAITS;

const OTHERS = [
  'swept',
  'kept',
  'answered',
  'messaged',
  'finished',
  'stopped',
  'cancelled',
  'cancelled if queued',
] as const;

type Other = (typeof OTHERS)[number];

export type Step = `${Runner} ${Deed}` | Wait | Other;

const isWait = (step: Step): step is Wait => step in WAITS;
const isOther = (step: Step): step is Other =>
  (OTHERS as readonly Step[]).includes(step);

interface ByRunner {
  readonly runner: Runner;
  readonly deed: Deed;
}

const DONE_BY = new Map<Step, ByRunner>(
  RUNNERS.flatMap((runner) =>
    DEEDS.map((deed): [Step, ByRunner] => [
      `${runner} ${deed}`,
      { runner, deed },
    ]),
  ),
);

const byRunner = (step: Step): ByRunner => {
  const done = DONE_BY.get(step);

  if (!done) {
    throw new Error(`no runner does ${step}`);
  }

  return done;
};

const WAIT_STEPS: readonly Wait[] = [
  '5 s pass',
  '59 s pass',
  '60 s pass',
  '5 min pass',
];

const stepsOf = (runner: Runner): readonly Step[] =>
  DEEDS.map((deed): Step => `${runner} ${deed}`);

export const ALL_STEPS: readonly Step[] = [
  ...RUNNERS.flatMap(stepsOf),
  ...WAIT_STEPS,
  ...OTHERS,
];

// ---- The orders ----

interface Order {
  // Its task decides on each hand-over, so the run waits for that.
  readonly pauses: boolean;
  // It records that it asked a person, where others ask through their requester.
  readonly recordsAsks: boolean;
}

const ORDERS = {
  'a task': { pauses: true, recordsAsks: false },
  'a conversation': { pauses: false, recordsAsks: false },
  'a spec': { pauses: false, recordsAsks: false },
  'a trial': { pauses: false, recordsAsks: true },
} as const satisfies Record<string, Order>;

export type OrderedBy = keyof typeof ORDERS;

export const ORDERERS: readonly OrderedBy[] = [
  'a task',
  'a conversation',
  'a spec',
  'a trial',
];

export interface History {
  readonly by: OrderedBy;
  readonly steps: readonly Step[];
}

export const labelOf = ({ by, steps }: History): string =>
  [`of ${by}`, ...steps].join('; ');

// Each history once, however many ways it was listed.
export const distinct = (histories: readonly History[]): readonly History[] => [
  ...new Map(histories.map((each) => [labelOf(each), each])).values(),
];

// ---- What can be seen of a run. Times are seconds since it was queued. ----

type State =
  | 'queued'
  | 'claimed'
  | 'suspended'
  | 'completed'
  | 'failed'
  | 'cancelled';

interface Outcome {
  readonly how: string;
  readonly exit: number;
  readonly detail: string | null;
  readonly tries: number | null;
}

interface Turn {
  readonly decided: 'pending' | 'kept';
  readonly at: number;
  readonly by: string;
  readonly said: string;
}

export interface Life {
  // Whether the last step was one it takes.
  readonly taken: boolean;
  readonly state: State;
  readonly runner: string | null;
  readonly leasedUntil: number | null;
  readonly attempt: number;
  readonly startedAt: number | null;
  readonly image: string | null;
  readonly stopAskedAt: number | null;
  readonly outcome: Outcome | null;
  readonly turn: Turn | null;
  readonly endedAt: number | null;
  // How often it has said that it ended.
  readonly toldEnds: number;
}

const IMAGE = `ghcr.io/acme/widgets@sha256:${'e'.repeat(64)}`;
const SAID = 'review: Which queue? (session_1)';

// ---- The rules ----

const LEASE = 60;
const MOST_LOST = 3;
const MOST_UNANSWERED = 6;

// What the rules need besides: these are not seen from outside.
interface Known extends Life {
  readonly lost: number;
  readonly unanswered: number;
  readonly claimableFrom: number;
  readonly asked: boolean;
}

const QUEUED: Known = {
  taken: true,
  state: 'queued',
  runner: null,
  leasedUntil: null,
  attempt: 1,
  startedAt: null,
  image: null,
  stopAskedAt: null,
  outcome: null,
  turn: null,
  endedAt: null,
  toldEnds: 0,
  lost: 0,
  unanswered: 0,
  claimableFrom: 0,
  asked: false,
};

const COMPLETED: Outcome = {
  how: 'completed',
  exit: 0,
  detail: null,
  tries: null,
};
const EXITED: Outcome = { ...COMPLETED, how: 'exited', exit: 1 };
// Spotlight ended it, not its agent.
const unrun = (
  how: string,
  detail: string | null = null,
  tries: number | null = null,
): Outcome => ({ how, exit: -1, detail, tries });

const ended = (
  known: Known,
  outcome: Outcome,
  at: number,
  runner: string | null = null,
): Known => ({
  ...known,
  state:
    outcome.how === 'cancelled'
      ? 'cancelled'
      : outcome.how === 'completed' || outcome.how === 'stopped'
        ? 'completed'
        : 'failed',
  runner,
  leasedUntil: null,
  outcome,
  turn: null,
  endedAt: at,
  toldEnds: known.toldEnds + 1,
});

const backOnQueue = (known: Known): Known => ({
  ...known,
  state: 'queued',
  runner: null,
  leasedUntil: null,
  startedAt: null,
  image: null,
  outcome: null,
  turn: null,
});

const nextAttempt = (known: Known): Known => ({
  ...backOnQueue(known),
  attempt: known.attempt + 1,
  unanswered: 0,
  claimableFrom: 0,
});

const lost = (known: Known, how: string, now: number): Known => {
  if (known.stopAskedAt !== null) {
    return ended(known, unrun('stopped'), now, known.runner);
  }

  const times = known.lost + 1;

  // A person may have answered already, so one that asked is not run again.
  return times === MOST_LOST || known.asked
    ? ended(known, unrun(how, null, times), now)
    : nextAttempt({ ...known, lost: times });
};

const unanswered = (known: Known, now: number): Known => {
  if (known.stopAskedAt !== null) {
    return ended(known, unrun('stopped'), now);
  }

  const times = known.unanswered + 1;

  return times === MOST_UNANSWERED
    ? ended(known, unrun('start-gate-unanswered', 'no answer', times), now)
    : {
        ...backOnQueue(known),
        unanswered: times,
        claimableFrom: now + Math.min(5 * 2 ** (times - 1), 120),
      };
};

// Null when it refuses the step.
const doneBy = (
  { runner, deed }: ByRunner,
  known: Known,
  order: Order,
  now: number,
): Known | null => {
  if (deed === 'claims') {
    return known.state === 'queued' && now >= known.claimableFrom
      ? { ...known, state: 'claimed', runner, leasedUntil: now + LEASE }
      : null;
  }
  if (known.state !== 'claimed' || known.runner !== runner) {
    return null;
  }

  switch (deed) {
    case 'renews':
      return { ...known, leasedUntil: now + LEASE };
    case 'starts':
      return known.startedAt === null
        ? { ...known, startedAt: now, image: IMAGE }
        : known;
    case 'gives it back':
      if (known.startedAt !== null) {
        return null;
      }

      return known.stopAskedAt === null
        ? backOnQueue(known)
        : ended(known, { ...COMPLETED, how: 'stopped' }, now, runner);
    case 'gets no answer from its hooks':
      return unanswered(known, now);
    case 'times out':
      return lost(known, 'timed-out', now);
    case 'asks a person':
      return order.recordsAsks ? { ...known, asked: true } : null;
    case 'fails':
    case 'reports a failed turn':
      return ended(known, EXITED, now, runner);
    case 'completes':
      return ended(known, COMPLETED, now, runner);
    case 'hands over':
      return order.pauses
        ? {
            ...known,
            state: 'suspended',
            runner: null,
            leasedUntil: null,
            outcome: COMPLETED,
            turn: { decided: 'pending', at: now, by: runner, said: SAID },
          }
        : ended(known, COMPLETED, now, runner);
  }
};

const doneToPaused = (
  step: Other,
  known: Known,
  turn: Turn,
  now: number,
): Known | null => {
  const stopped = ended(known, unrun('stopped'), now);

  switch (step) {
    case 'swept':
      return null;
    case 'kept':
      return known.stopAskedAt === null
        ? { ...known, turn: { ...turn, decided: 'kept' } }
        : stopped;
    case 'answered':
    case 'messaged':
      return known.stopAskedAt === null ? nextAttempt(known) : stopped;
    case 'finished':
    case 'cancelled':
      return ended(known, COMPLETED, turn.at);
    case 'stopped':
      return turn.decided === 'kept'
        ? stopped
        : { ...known, stopAskedAt: known.stopAskedAt ?? now };
    case 'cancelled if queued':
      return known;
  }
};

const done = (step: Other, known: Known, now: number): Known | null => {
  if (known.turn) {
    return doneToPaused(step, known, known.turn, now);
  }

  const claimed = known.state === 'claimed';

  switch (step) {
    case 'swept':
      return known.leasedUntil !== null && known.leasedUntil <= now
        ? lost(known, 'runner-lost', now)
        : null;
    case 'stopped':
      return claimed
        ? { ...known, stopAskedAt: known.stopAskedAt ?? now }
        : null;
    case 'cancelled':
    case 'cancelled if queued':
      if (known.state === 'queued') {
        return ended(known, unrun('cancelled', 'by a person'), now);
      }

      return claimed && step === 'cancelled'
        ? { ...known, stopAskedAt: known.stopAskedAt ?? now }
        : known;
    // Only a paused run hears its task decide.
    case 'kept':
    case 'answered':
    case 'messaged':
    case 'finished':
      return known;
  }
};

// The life the rules give it: how it is after each step.
export const lifeByRule = ({ by, steps }: History): readonly Life[] => {
  const lives: Life[] = [];
  let known = QUEUED;
  let now = 0;

  for (const step of steps) {
    if (isWait(step)) {
      now += WAITS[step];
      continue;
    }

    const next = isOther(step)
      ? done(step, known, now)
      : doneBy(byRunner(step), known, ORDERS[by], now);

    known = { ...(next ?? known), taken: next !== null };

    const {
      lost: _lost,
      unanswered: _unanswered,
      claimableFrom: _claimableFrom,
      asked: _asked,
      ...life
    } = known;

    lives.push(life);
  }

  return lives;
};

// ---- The run itself ----

const START = Date.UTC(2026, 11, 10, 12);

const at = (seconds: number): Date => new Date(START + seconds * 1000);
const secondsAt = (time: Date): number => (time.getTime() - START) / 1000;
const secondsOf = (time: Date | null): number | null => time && secondsAt(time);

const REPORT = HandoverReport.of({
  handover: Handover.of({ next: 'review', note: 'Which queue?' }),
  session: HarnessSession.of('session_1'),
});
const exiting = (code: number): RunOutcome =>
  RunOutcome.of({ exitCode: ExitCode.of(code), failed: code !== 0 });

const ORDERED = {
  'a task': () => orderedFor.holdingTurn('task_1'),
  'a conversation': () => orderedFor.conversing('chat_1'),
  'a spec': () => orderedFor.spec('run_1'),
  'a trial': () => orderedFor.isolated('run_1'),
} as const satisfies Record<OrderedBy, unknown>;

const queuedRun = (by: OrderedBy): Run => {
  const run = Run.enqueue({
    id: RunId.of('run_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    harness: HarnessId.of('claude-code'),
    ...ORDERED[by](),
    now: at(0),
    spec: RunSpec.of({
      command: { executable: 'sh', args: [] },
      briefing: 'Fix the queue.',
      handover: { options: [], noteLimit: 0 },
      resume: {},
    }),
  });

  run.pullEvents();

  return run;
};

const DOES: Readonly<Record<Deed, (run: Run, by: RunnerId, now: Date) => Run>> =
  {
    claims: (run, by, now) => run.claim(claimer(by), now),
    renews: (run, by, now) => run.renewLease(by, now),
    starts: (run, by, now) => run.startedIn(by, RunnerImage.of(IMAGE), now),
    'gives it back': (run, by, now) => run.unclaimedBy(by, now),
    'gets no answer from its hooks': (run, by, now) =>
      run.requeue(by, now, 'no answer'),
    'times out': (run, by, now) => run.timedOut(by, now),
    'asks a person': (run, by) => run.askedAPersonBy(by),
    completes: (run, by, now) => run.complete(by, exiting(0), REPORT, now),
    fails: (run, by, now) => run.complete(by, exiting(1), REPORT, now),
    'hands over': (run, by, now) => run.reportTurn(by, exiting(0), REPORT, now),
    'reports a failed turn': (run, by, now) =>
      run.reportTurn(by, exiting(1), REPORT, now),
  };

const HAPPENS: Readonly<Record<Other, (run: Run, now: Date) => Run>> = {
  swept: (run, now) => run.expireLease(now),
  kept: (run, now) => run.keep(run.attempt, now),
  answered: (run, now) => run.resumed(run.attempt, 'answered', [], now),
  messaged: (run, now) => run.resumed(run.attempt, 'messages', [], now),
  finished: (run) => run.finished(run.attempt),
  stopped: (run, now) => run.requestStop(now),
  cancelled: (run, now) => run.cancel('by a person', now).run,
  'cancelled if queued': (run, now) =>
    run.cancelledIfQueued('by a person', now).run,
};

const outcomeSeen = (outcome: RunOutcome): Outcome => ({
  how: outcome.stopped ? 'stopped' : (outcome.failure?.code ?? 'completed'),
  exit: outcome.exitCode.value,
  detail: outcome.detail,
  tries: outcome.attempts,
});

const lifeOf = (run: Run, taken: boolean, toldEnds: number): Life => {
  const { turn } = run;

  return {
    taken,
    state: run.state,
    runner: run.claimedBy?.value ?? null,
    leasedUntil: secondsOf(run.leaseExpiresAt),
    attempt: run.attempt.number,
    startedAt: secondsOf(run.startedAt),
    image: run.ranIn?.value ?? null,
    stopAskedAt: secondsOf(run.stopRequestedAt),
    outcome: run.outcome && outcomeSeen(run.outcome),
    turn: turn && {
      decided: turn.state,
      at: secondsAt(turn.suspendedAt),
      by: turn.reportedBy.value,
      said: `${turn.report.handover?.next}: ${turn.report.handover?.note} (${turn.report.session?.value})`,
    },
    endedAt: secondsOf(run.endedAt),
    toldEnds,
  };
};

const ENDS = ['run.ended', 'run.cancelled', 'run.exhausted'];

// The life it has. Between two steps it may be kept elsewhere, such as in its row.
export const lifeLived = (
  { by, steps }: History,
  keptAs: (run: Run) => Run = (run) => run,
): readonly Life[] => {
  const lives: Life[] = [];
  let run = queuedRun(by);
  let now = 0;
  let toldEnds = 0;

  for (const step of steps) {
    if (isWait(step)) {
      now += WAITS[step];
      continue;
    }

    let taken = true;

    try {
      if (isOther(step)) {
        run = HAPPENS[step](run, at(now));
      } else {
        const { runner, deed } = byRunner(step);

        run = DOES[deed](run, RunnerId.of(runner), at(now));
      }
    } catch (error) {
      if (!(error instanceof InvalidRunTransitionError)) {
        throw error;
      }
      taken = false;
    }

    toldEnds += run
      .pullEvents()
      .filter((each) => ENDS.includes(each.kind)).length;
    run = keptAs(run);
    lives.push(lifeOf(run, taken, toldEnds));
  }

  return lives;
};

// Only some of what can be seen, after each step.
export const only =
  (...parts: readonly (keyof Life)[]) =>
  (lives: readonly Life[]): readonly unknown[] =>
    lives.map((life) =>
      Object.fromEntries(parts.map((part) => [part, life[part]])),
    );
