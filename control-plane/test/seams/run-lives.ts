// What two runners, the sweeper, people and its task do to a run, what the rules say becomes of it, and what does.
import {
  type CancelledRun,
  type QueuedCancellation,
  Run,
} from '@runs/domain/aggregates/run.aggregate';
import {
  claimer,
  orderedFor,
  OWN_POOL,
} from '@runs/domain/aggregates/run.fake-spec';
import { InvalidRunTransitionError } from '@runs/domain/exceptions/invalid-run-transition.error';
import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { HandoverReport } from '@runs/domain/value-objects/handover-report.vo';
import { Handover } from '@runs/domain/value-objects/handover.vo';
import { HarnessSession } from '@runs/domain/value-objects/harness-session.vo';
import { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import {
  stageFrom,
  stageRowOf,
} from '@runs/infrastructure/persistence/drizzle/run-row.persistence';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { CheckoutHead } from '@shared-kernel/domain/value-objects/checkout-head.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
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
  'meets the usage limit',
  'is refused its credential',
  'may not use its secrets any more',
  'is refused a key of its own',
  'cannot fetch',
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
  'reserved for b',
  'swept',
  'kept',
  'answered',
  'messaged',
  'answered, naming no turn',
  'decided on another turn',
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
  // It waits on the queue while its model account is held, where others fail.
  readonly waitsOutHolds: boolean;
}

const ORDERS = {
  'a task': { pauses: true, recordsAsks: false, waitsOutHolds: true },
  'a conversation': { pauses: false, recordsAsks: false, waitsOutHolds: false },
  'a spec': { pauses: false, recordsAsks: false, waitsOutHolds: false },
  'a trial': { pauses: false, recordsAsks: true, waitsOutHolds: false },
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

// Something it tells the rest of Spotlight, with what it says.
type Telling = Readonly<Record<string, unknown>> & {
  readonly told: string;
};

export interface Life {
  // Whether the last step was one it takes.
  readonly taken: boolean;
  readonly state: State;
  readonly runner: string | null;
  readonly leasedUntil: number | null;
  readonly reservedFor: string | null;
  // The pool of the last runner that claimed it from one.
  readonly ranOn: string | null;
  readonly attempt: number;
  readonly startedAt: number | null;
  readonly image: string | null;
  readonly stopAskedAt: number | null;
  readonly outcome: Outcome | null;
  readonly turn: Turn | null;
  readonly endedAt: number | null;
  // Where the last report that named commits left its checkouts.
  readonly heads: readonly string[];
  // The harness session and the ask that its next attempt goes on with.
  readonly goesOnWith: string | null;
  // What cancelling it answered, if that was the last step.
  readonly answered: Readonly<Record<string, unknown>> | null;
  // How often it has said that it ended.
  readonly toldEnds: number;
  // What the last step made it tell, in no order.
  readonly tells: readonly Telling[];
}

const IMAGE = `ghcr.io/acme/widgets@sha256:${'e'.repeat(64)}`;
const NOTE = 'review: Which queue?';
const SESSION = 'session_1';
const HEAD = 'd'.repeat(40);
const SAID = `${NOTE} (${SESSION})`;

// ---- The rules ----

const LEASE = 60;
const MOST_LOST = 3;
const MOST_UNANSWERED = 6;
const MOST_HELD = 6;
const MOST_UNFETCHED = 4;
const RESERVED = 300;
// Runner a comes from a pool. That of b is gone.
const POOL = 'burst';

// What the rules need besides: these are not seen from outside.
interface Known extends Life {
  readonly lost: number;
  readonly held: number;
  readonly unfetched: number;
  readonly reservedUntil: number;
  // The attempt before this one timed out.
  readonly timedOut: boolean;
  readonly unanswered: number;
  readonly claimableFrom: number;
  readonly asked: boolean;
}

const QUEUED: Known = {
  taken: true,
  state: 'queued',
  runner: null,
  leasedUntil: null,
  reservedFor: null,
  ranOn: null,
  attempt: 1,
  startedAt: null,
  image: null,
  stopAskedAt: null,
  outcome: null,
  turn: null,
  endedAt: null,
  heads: [],
  goesOnWith: null,
  answered: null,
  toldEnds: 0,
  tells: [],
  lost: 0,
  held: 0,
  unfetched: 0,
  reservedUntil: 0,
  timedOut: false,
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

const telling = (
  known: Known,
  told: string,
  says: Readonly<Record<string, unknown>> = {},
): Known => ({ ...known, tells: [...known.tells, { told, ...says }] });

// An agent may have worked in it: in this attempt, or in one before.
const hasStarted = ({ startedAt, attempt }: Known): boolean =>
  startedAt !== null || attempt > 1;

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
  reservedFor: null,
  outcome,
  turn: null,
  endedAt: at,
  toldEnds: known.toldEnds + 1,
});

type EndedBy = 'turn' | 'stop' | 'requeue-limit' | 'cancellation';

// It ends, and tells how. Only one whose runner reported at its end has its report with it.
const endedAs = (
  known: Known,
  outcome: Outcome,
  at: number,
  endedBy: EndedBy,
  how: {
    // The runner that ended it, or whose turn ends it.
    readonly toldBy?: string;
    readonly reported?: true;
    // The runner it still names.
    readonly keepsRunner?: string | null;
  } = {},
): Known =>
  telling(ended(known, outcome, at, how.keepsRunner ?? null), 'run.ended', {
    outcome,
    claimedBy: how.toldBy ?? null,
    handover: how.reported ? NOTE : null,
    session: how.reported ? SESSION : null,
    attempt: known.attempt,
    asked: known.asked,
    started: hasStarted(known),
    reported: how.reported ?? false,
    endedAt: at,
    endedBy,
  });

const endedByTurn = (
  known: Known,
  outcome: Outcome,
  now: number,
  runner: string,
): Known =>
  endedAs({ ...known, heads: [HEAD] }, outcome, now, 'turn', {
    toldBy: runner,
    reported: true,
    keepsRunner: runner,
  });

// The runner reserved for it is let go, unless it is the one that claims it.
const letGo = (known: Known, claiming: string | null = null): Known =>
  known.reservedFor === null || known.reservedFor === claiming
    ? known
    : telling(known, 'run.reservation-dropped', { runner: known.reservedFor });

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
  timedOut: false,
  unanswered: 0,
  claimableFrom: 0,
});

const lost = (
  before: Known,
  how: 'runner-lost' | 'timed-out',
  now: number,
): Known => {
  const known = telling(before, 'run.lease-expired', {
    runner: before.runner,
    at: now,
    attempt: before.attempt,
  });

  if (known.stopAskedAt !== null) {
    return endedAs(known, unrun('stopped'), now, 'stop', {
      keepsRunner: known.runner,
    });
  }

  const times = known.lost + 1;

  // A person may have answered already, so one that asked is not run again.
  return times === MOST_LOST || known.asked
    ? telling(ended(known, unrun(how, null, times), now), 'run.exhausted', {
        attempt: known.attempt,
        expiredLeases: times,
        asked: known.asked,
        failure: how,
        started: hasStarted(known),
        endedAt: now,
      })
    : {
        ...nextAttempt({ ...known, lost: times }),
        timedOut: how === 'timed-out',
      };
};

// Its model account is held: the limit is met, or the credential refused. Or the operator lets its runner use no secrets any more.
const held = (
  known: Known,
  how: 'usage-limited' | 'credential-rejected' | 'secrets-not-allowed',
  order: Order,
  now: number,
  runner: string,
): Known => {
  const times = known.held + 1;

  if (known.stopAskedAt !== null || !order.waitsOutHolds) {
    return endedByTurn(known, { ...EXITED, how }, now, runner);
  }

  return times === MOST_HELD
    ? endedByTurn(known, { ...EXITED, how, tries: times }, now, runner)
    : telling(nextAttempt({ ...known, held: times }), `run.${how}`, {
        runner,
        at: now,
        attempt: known.attempt,
      });
};

const unfetched = (known: Known, now: number, runner: string): Known => {
  const how = 'unfetched';
  const times = known.unfetched + 1;

  if (known.stopAskedAt !== null) {
    return endedByTurn(known, { ...EXITED, how }, now, runner);
  }
  if (times === MOST_UNFETCHED) {
    return endedByTurn(known, { ...EXITED, how, tries: times }, now, runner);
  }

  const retryAt = now + Math.min(30 * 2 ** (times - 1), 120);

  return telling(
    {
      ...nextAttempt({ ...known, unfetched: times }),
      claimableFrom: retryAt,
    },
    'run.unfetched',
    { runner, at: now, attempt: known.attempt, retryAt },
  );
};

const unanswered = (known: Known, now: number): Known => {
  if (known.stopAskedAt !== null) {
    return endedAs(known, unrun('stopped'), now, 'stop');
  }

  const times = known.unanswered + 1;

  return times === MOST_UNANSWERED
    ? endedAs(
        known,
        unrun('start-gate-unanswered', 'no answer', times),
        now,
        'requeue-limit',
      )
    : telling(
        {
          ...backOnQueue(known),
          unanswered: times,
          claimableFrom: now + Math.min(5 * 2 ** (times - 1), 120),
        },
        'run.requeued',
        { runner: known.runner },
      );
};

// Null when it refuses the step.
const doneBy = (
  { runner, deed }: ByRunner,
  known: Known,
  order: Order,
  now: number,
): Known | null => {
  if (deed === 'claims') {
    const kept =
      known.reservedFor !== null &&
      known.reservedFor !== runner &&
      now < known.reservedUntil;

    return known.state === 'queued' && now >= known.claimableFrom && !kept
      ? telling(
          {
            ...letGo(known, runner),
            state: 'claimed',
            runner,
            leasedUntil: now + LEASE,
            reservedFor: null,
            ranOn: runner === 'a' ? POOL : known.ranOn,
          },
          'run.claimed',
          { runner },
        )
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
        ? telling({ ...known, startedAt: now, image: IMAGE }, 'run.started', {
            runner,
          })
        : known;
    case 'gives it back':
      if (known.startedAt !== null) {
        return null;
      }

      return known.stopAskedAt === null
        ? telling(backOnQueue(known), 'run.unclaimed', { runner })
        : endedAs(known, { ...COMPLETED, how: 'stopped' }, now, 'stop', {
            toldBy: runner,
            keepsRunner: runner,
          });
    case 'gets no answer from its hooks':
      return unanswered(known, now);
    case 'times out':
      return lost(known, 'timed-out', now);
    case 'asks a person':
      if (!order.recordsAsks) {
        return null;
      }

      return known.asked
        ? known
        : telling({ ...known, asked: true }, 'run.asked-a-person', { runner });
    case 'meets the usage limit':
      return held(known, 'usage-limited', order, now, runner);
    case 'is refused its credential':
      return held(known, 'credential-rejected', order, now, runner);
    case 'may not use its secrets any more':
      return held(known, 'secrets-not-allowed', order, now, runner);
    // No other run signs in with that key, so nothing is held.
    case 'is refused a key of its own':
      return endedByTurn(
        known,
        { ...EXITED, how: 'credential-rejected' },
        now,
        runner,
      );
    case 'cannot fetch':
      return unfetched(known, now, runner);
    case 'fails':
    case 'reports a failed turn':
      return endedByTurn(known, EXITED, now, runner);
    case 'completes':
      return endedByTurn(known, COMPLETED, now, runner);
    case 'hands over':
      return order.pauses
        ? telling(
            {
              ...known,
              state: 'suspended',
              runner: null,
              leasedUntil: null,
              outcome: COMPLETED,
              heads: [HEAD],
              goesOnWith: SAID,
              turn: {
                decided: 'pending',
                at: now,
                by: runner,
                said: `${SAID} at ${HEAD}`,
              },
            },
            'run.suspended',
            { runner, at: now, attempt: known.attempt },
          )
        : endedByTurn(known, COMPLETED, now, runner);
  }
};

const stopAsked = (known: Known, now: number): Known =>
  known.stopAskedAt === null
    ? telling({ ...known, stopAskedAt: now }, 'run.stop-requested')
    : known;

const doneToPaused = (
  step: Other,
  known: Known,
  turn: Turn,
  now: number,
): Known | null => {
  const stopped = endedAs(known, unrun('stopped'), now, 'stop');
  // Its trace shows the pause where it handed over, or that it goes on at once.
  const paused = (from: Known, at: number, resumesAtOnce: boolean): Known =>
    telling(from, 'run.paused', { attempt: known.attempt, at, resumesAtOnce });

  switch (step) {
    case 'swept':
    case 'reserved for b':
      return null;
    case 'kept':
      if (turn.decided === 'kept') {
        return known;
      }

      return known.stopAskedAt === null
        ? paused(
            { ...known, turn: { ...turn, decided: 'kept' } },
            turn.at,
            false,
          )
        : stopped;
    case 'answered, naming no turn':
    case 'answered':
    case 'messaged': {
      // Its task still decides on the turn, and may keep it.
      if (step === 'answered, naming no turn' && turn.decided === 'pending') {
        return known;
      }
      if (known.stopAskedAt !== null) {
        return stopped;
      }

      const resumed = telling(nextAttempt(known), 'run.resumed');

      // Kept, it showed its pause already.
      if (turn.decided === 'kept') {
        return resumed;
      }

      return step === 'messaged'
        ? paused(resumed, now, true)
        : paused(resumed, turn.at, false);
    }
    case 'finished':
    case 'cancelled':
      return endedAs(
        known,
        COMPLETED,
        turn.at,
        step === 'finished' ? 'turn' : 'cancellation',
        { toldBy: turn.by },
      );
    case 'stopped':
      return turn.decided === 'kept' ? stopped : stopAsked(known, now);
    case 'cancelled if queued':
    case 'decided on another turn':
      return known;
  }
};

const done = (step: Other, known: Known, now: number): Known | null => {
  if (known.turn) {
    return doneToPaused(step, known, known.turn, now);
  }

  const claimed = known.state === 'claimed';

  switch (step) {
    case 'reserved for b':
      return known.state === 'queued' &&
        known.reservedFor === null &&
        now >= known.claimableFrom
        ? telling(
            { ...known, reservedFor: 'b', reservedUntil: now + RESERVED },
            'run.reserved',
            { runner: 'b', pool: 'pool_1' },
          )
        : null;
    case 'swept':
      return known.leasedUntil !== null && known.leasedUntil <= now
        ? lost(known, 'runner-lost', now)
        : null;
    case 'stopped':
      return claimed ? stopAsked(known, now) : null;
    case 'cancelled':
    case 'cancelled if queued':
      if (known.state === 'queued') {
        return telling(
          ended(letGo(known), unrun('cancelled', 'by a person'), now),
          'run.cancelled',
          {
            attempt: known.attempt,
            asked: known.asked,
            started: hasStarted(known),
            endedAt: now,
            endedInItsWork: known.timedOut ? 'timed-out' : null,
          },
        );
      }

      return claimed && step === 'cancelled' ? stopAsked(known, now) : known;
    // Only a paused run hears its task decide.
    case 'kept':
    case 'answered':
    case 'messaged':
    case 'answered, naming no turn':
    case 'decided on another turn':
    case 'finished':
      return known;
  }
};

// Cancelling says what it found, and whether an agent may have worked in it.
const answeredTo = (step: Step, known: Known): Life['answered'] => {
  const started = hasStarted(known);

  if (step === 'cancelled') {
    return { was: known.endedAt === null ? known.state : 'ended', started };
  }
  if (step !== 'cancelled if queued') {
    return null;
  }

  return known.state === 'queued'
    ? { outcome: 'cancelled', started }
    : { outcome: known.endedAt === null ? 'claimed' : 'ended' };
};

const inOrder = (tells: readonly Telling[]): readonly Telling[] =>
  [...tells].sort((one, other) => (one.told < other.told ? -1 : 1));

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

    const quiet: Known = { ...known, tells: [] };
    const next = isOther(step)
      ? done(step, quiet, now)
      : doneBy(byRunner(step), quiet, ORDERS[by], now);

    known = {
      ...(next ?? quiet),
      taken: next !== null,
      answered: answeredTo(step, quiet),
    };

    const {
      lost: _lost,
      held: _held,
      unfetched: _unfetched,
      reservedUntil: _reservedUntil,
      timedOut: _timedOut,
      unanswered: _unanswered,
      claimableFrom: _claimableFrom,
      asked: _asked,
      ...life
    } = known;

    lives.push({ ...life, tells: inOrder(life.tells) });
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
  session: HarnessSession.of(SESSION),
  heads: [CheckoutHead.of({ path: 'widgets', commit: HEAD })],
});
const failing = (why: {
  readonly setupFailed?: boolean;
  readonly unfetched?: boolean;
  readonly usageLimited?: boolean;
  readonly credentialRejected?: boolean;
  readonly secretsNotAllowed?: boolean;
}): RunOutcome =>
  RunOutcome.of({ exitCode: ExitCode.of(1), failed: true, ...why });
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
    claims: (run, by, now) =>
      run.claim(claimer(by, 'ws_1', by.value === 'a' ? OWN_POOL : null), now),
    'meets the usage limit': (run, by, now) =>
      run.complete(by, failing({ usageLimited: true }), REPORT, now),
    'is refused its credential': (run, by, now) =>
      run.complete(by, failing({ credentialRejected: true }), REPORT, now),
    'may not use its secrets any more': (run, by, now) =>
      run.complete(
        by,
        failing({ credentialRejected: true, secretsNotAllowed: true }),
        REPORT,
        now,
        false,
        true,
      ),
    'is refused a key of its own': (run, by, now) =>
      run.complete(
        by,
        failing({ credentialRejected: true }),
        REPORT,
        now,
        false,
        true,
      ),
    'cannot fetch': (run, by, now) =>
      run.complete(
        by,
        failing({ setupFailed: true, unfetched: true }),
        REPORT,
        now,
      ),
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

const HAPPENS: Readonly<
  Record<
    Other,
    (run: Run, now: Date) => Run | CancelledRun | QueuedCancellation
  >
> = {
  'reserved for b': (run, now) =>
    run.reservedFor(RunnerId.of('b'), PoolId.of('pool_1'), now),
  swept: (run, now) => run.expireLease(now),
  kept: (run, now) => run.keep(run.attempt, now),
  answered: (run, now) => run.resumed(run.attempt, 'answered', [], now),
  messaged: (run, now) => run.resumed(run.attempt, 'messages', [], now),
  'answered, naming no turn': (run, now) =>
    run.resumed(null, 'answered', [], now),
  'decided on another turn': (run, now) => {
    const another = RunAttempt.of(run.id, run.attempt.number === 1 ? 2 : 1);

    return run
      .keep(another, now)
      .resumed(another, 'messages', [], now)
      .finished(another);
  },
  finished: (run) => run.finished(run.attempt),
  stopped: (run, now) => run.requestStop(now),
  cancelled: (run, now) => run.cancel('by a person', now),
  'cancelled if queued': (run, now) =>
    run.cancelledIfQueued('by a person', now),
};

const outcomeSeen = (outcome: RunOutcome): Outcome => ({
  how: outcome.stopped ? 'stopped' : (outcome.failure?.code ?? 'completed'),
  exit: outcome.exitCode.value,
  detail: outcome.detail,
  tries: outcome.attempts,
});

// All that an event says, but whose run it is.
const heard = (event: DomainEvent): Telling => {
  const {
    kind,
    runId: _runId,
    workspaceId: _workspaceId,
    requester: _requester,
    ...says
  }: Record<string, unknown> & { readonly kind: string } = { ...event };

  return {
    told: kind,
    ...Object.fromEntries(
      Object.entries(says).map(([name, said]) => [name, plainly(said)]),
    ),
  };
};

const plainly = (said: unknown): unknown => {
  if (said instanceof Date) {
    return secondsAt(said);
  }
  if (said instanceof RunOutcome) {
    return outcomeSeen(said);
  }
  if (said instanceof RunAttempt) {
    return said.number;
  }
  if (said instanceof Handover) {
    return `${said.next}: ${said.note}`;
  }

  return said instanceof RunnerId ||
    said instanceof PoolId ||
    said instanceof HarnessSession
    ? said.value
    : said;
};

const lifeOf = (
  run: Run,
  taken: boolean,
  toldEnds: number,
  tells: readonly Telling[],
  answered: Life['answered'],
): Life => {
  const { turn } = run;
  const { resume } = run.spec.claimed;

  return {
    taken,
    state: run.state,
    runner: run.claimedBy?.value ?? null,
    leasedUntil: secondsOf(run.leaseExpiresAt),
    reservedFor: run.reservation && run.reservation.runner.value,
    ranOn: run.ranOn && run.ranOn.key,
    attempt: run.attempt.number,
    startedAt: secondsOf(run.startedAt),
    image: run.ranIn?.value ?? null,
    stopAskedAt: secondsOf(run.stopRequestedAt),
    outcome: run.outcome && outcomeSeen(run.outcome),
    turn: turn && {
      decided: turn.state,
      at: secondsAt(turn.suspendedAt),
      by: turn.reportedBy.value,
      said: `${turn.report.handover?.next}: ${turn.report.handover?.note} (${turn.report.session?.value}) at ${turn.report.heads.map((head) => head.commit).join()}`,
    },
    endedAt: secondsOf(run.endedAt),
    heads: run.endHeads.map((head) => head.commit),
    goesOnWith: run.spec.resumesSession
      ? `${resume.asked?.next}: ${resume.asked?.note} (${resume.sessionId})`
      : null,
    answered,
    toldEnds,
    tells,
  };
};

// The run as its row gives it back.
export const storedAndRead = (run: Run, version = run.version): Run =>
  Run.rehydrate({
    ...run,
    ...run.ordered,
    version,
    attempt: run.attempt.number,
    suspendedAttempts: run.suspendedAttempts.map((each) => each.number),
    unfetchedAttempts: run.unfetchedAttempts.map((each) => each.number),
    heldAttempts: run.heldAttempts.map((each) => each.number),
    timedOutAttempts: run.timedOutAttempts.map((each) => each.number),
    retryProbeAttempts: run.retryProbeAttempts.map((each) => each.number),
    stage: stageFrom({ id: run.id.value, ...stageRowOf(run.stage) }),
  });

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
    let answered: Life['answered'] = null;

    try {
      if (isOther(step)) {
        const happened = HAPPENS[step](run, at(now));

        if (happened instanceof Run) {
          run = happened;
        } else {
          ({ run, ...answered } = happened);
        }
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

    const events = run.pullEvents();

    toldEnds += events.filter((each) => ENDS.includes(each.kind)).length;
    run = keptAs(run);
    lives.push(
      lifeOf(run, taken, toldEnds, inOrder(events.map(heard)), answered),
    );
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
