// How a change stack gets its layers, as sessions draft it well, badly or not at all, and servers come and go.
//
//   nobody looked at it yet    // → no session is ordered
//   the draft breaks the rules    // → another session drafts it, four at the most
//   a server is gone before it saved what its session gave    // → the next one reads the same session, and its cost is counted
//   a draft failed, and the next session is not asked for yet    // → the page says that it is tried again
//   a session never answers    // → the stack is given up after a day
//   a server is gone, and the session it left gives nothing    // → the next server asks for another one
//   a slow server saves after another one took over    // → it changes nothing
//   a layer fails and no session mends it    // → the layers stay, and the wait for it ends once
import { setImmediate } from 'node:timers/promises';

import type {
  ChangeStackGeneratorPort,
  GeneratedChangeStack,
} from '@change-review/application/ports/change-stack-generator.port';
import type { DiffReaderPort } from '@change-review/application/ports/diff-reader.port';
import { SESSION_WAITING } from '@change-review/application/ports/session-waiting';
import type { SymbolIndexerPort } from '@change-review/application/ports/symbol-indexer.port';
import type { WorkPort } from '@change-review/application/ports/work.port';
import { GenerateChangeStack } from '@change-review/application/services/generate-change-stack.service';
import { HeldStacks } from '@change-review/application/services/held-stacks.service';
import { RedraftChangeStack } from '@change-review/application/services/redraft-change-stack.service';
import { StackWaits } from '@change-review/application/services/stack-waits.service';
import { WakeSessionWaits } from '@change-review/application/services/wake-session-waits.service';
import { WorkChangeStacks } from '@change-review/application/services/work-change-stacks.service';
import type { StackCheck } from '@change-review/domain/aggregates/stack-check.aggregate';
import type { QuestionAnswerRepository } from '@change-review/domain/repositories/question-answer.repository';
import type { StackCheckRepository } from '@change-review/domain/repositories/stack-check.repository';
import type { CodeReading } from '@change-review/domain/services/code-reading';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import { CheckRequest } from '@change-review/domain/value-objects/check-request.vo';
import type { DraftingRound } from '@change-review/domain/value-objects/drafting-round.vo';
import { SessionFailure } from '@change-review/domain/value-objects/session-failure.vo';
import { StackCheckId } from '@change-review/domain/value-objects/stack-check-id.vo';
import type { DraftedCohort } from '@change-review/domain/value-objects/stack-cohort.vo';
import { LayerId } from '@change-review/domain/value-objects/stack-ids';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import { itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import type { ModelCall } from '@shared-kernel/domain/value-objects/model-usage.vo';
import {
  JOB_LEASE_MS,
  MAX_WAIT_MS,
} from '@shared-kernel/domain/value-objects/pending-job.vo';
import {
  differs,
  type Observation,
  oracleProperty,
  pass,
  type Verdict,
} from '@tanstack/oracles';

import { begunStack, SILENT, stacksInMemory } from './change-stacks-in-memory';
import { noting, saying, seen } from './histories';

const SETTLINGS = [
  'the session drafts it',
  'the session breaks the rules',
  'the session fails',
  'no harness runs the session',
] as const;

type Settling = (typeof SETTLINGS)[number];

const IN_THE_LAST_MINUTE =
  'the session drafts it in the last minute of the slow server, and another server works';

const DRAFTED_BETWEEN_TWO_LOOKS =
  'a server works, half a minute later the session drafts it, and a server works at once';

const NO_SERVER_FOR_A_DAY = 'no server is there for a day';

// It found that the session was of no use, and no server asks for the next one.
const LEFT_ALONE = 'a server looks once, and then no server is there for a day';

// The wake comes before the first look at the stack.
const HEARD_FIRST = {
  'a server is back, and hears first that the session drafted it':
    'the session drafts it',
  'a server is back, and hears first that the session failed':
    'the session fails',
} as const satisfies Readonly<Record<string, Settling>>;

const HEARINGS = [
  'a server is back, and hears first that the session drafted it',
  'a server is back, and hears first that the session failed',
] as const satisfies readonly (keyof typeof HEARD_FIRST)[];

const SILENT_FOR_A_DAY = 'servers work for a day, and the session is silent';

const STEPS = [
  'someone looks at it',
  'a server works',
  'a server starts, and is slow',
  'the slow server is done',
  'half an hour passes',
  NO_SERVER_FOR_A_DAY,
  LEFT_ALONE,
  ...HEARINGS,
  IN_THE_LAST_MINUTE,
  DRAFTED_BETWEEN_TWO_LOOKS,
  SILENT_FOR_A_DAY,
  ...SETTLINGS,
  'a layer fails',
  'the same change is stacked again, and looked at',
] as const;

type Step = (typeof STEPS)[number];

const STARTS = {
  held: [],
  'looked at': ['someone looks at it'],
  'being drafted': ['someone looks at it', 'a server works'],
  'failed twice': [
    'someone looks at it',
    'a server works',
    'the session fails',
    'a server works',
    'a server works',
    'the session breaks the rules',
    'a server works',
  ],
  'on its last session': [
    'someone looks at it',
    'a server works',
    'the session fails',
    'a server works',
    'a server works',
    'the session breaks the rules',
    'a server works',
    'a server works',
    'the session fails',
    'a server works',
    'a server works',
  ],
  'left by a server': [
    'someone looks at it',
    'a server starts, and is slow',
    'half an hour passes',
    'a server works',
  ],
  'left by two servers': [
    'someone looks at it',
    'a server starts, and is slow',
    'half an hour passes',
    'a server starts, and is slow',
    'half an hour passes',
    'a server works',
  ],
  'left with a failed session': [
    'someone looks at it',
    'a server starts, and is slow',
    'half an hour passes',
    'the session fails',
  ],
  ready: [
    'someone looks at it',
    'a server works',
    'the session drafts it',
    'a server works',
  ],
  'being mended': [
    'someone looks at it',
    'a server works',
    'the session drafts it',
    'a server works',
    'a layer fails',
    'a server works',
  ],
} as const satisfies Readonly<Record<string, readonly Step[]>>;

type Start = keyof typeof STARTS;

const ALL_STARTS = [
  'held',
  'looked at',
  'being drafted',
  'failed twice',
  'on its last session',
  'left by a server',
  'left by two servers',
  'left with a failed session',
  'ready',
  'being mended',
] as const satisfies readonly Start[];

const MOST_TRIES = 4;

type Phase = 'held' | 'drafting' | 'ready' | 'mending' | 'failed';

type Failure = 'not-generated' | 'broke-rules' | 'no-draft-in-time';

// Where the stack stands by the rule. tries: how many sessions were ordered to draft it, or to mend it since a layer failed, and how many servers were lost on the way.
interface Stood {
  readonly phase: Phase;
  readonly tries: number;
  readonly session: 'none' | 'open' | Settling;
  // Whether a server was lost since the session was ordered, and whether that is more than a day ago.
  readonly left: boolean;
  readonly old: boolean;
  // The day to wait for it is over: it is read once more, and no other is ordered.
  readonly lastLook: boolean;
  // Nobody ordered the next session for a day.
  readonly leftAlone: boolean;
  // Whether the wait for it had begun before a server was lost, or goes on from that for the session before it.
  readonly waited: boolean;
  // A server that is slow holds the stack, for half an hour at most. saw: what it found of the session when it started.
  readonly slow: {
    readonly holds: 'yes' | 'too long' | 'no more';
    readonly saw: 'open' | Settling;
  } | null;
  // How many servers brought something after another one had taken over.
  readonly late: number;
  readonly ordered: number;
  readonly cost: number;
  // What the last draft broke, for the next session to be told, and what each session was told.
  readonly broke: readonly string[];
  readonly briefed: readonly (readonly string[])[];
  readonly layers: 'none' | 'drafted' | 'mended';
  readonly failure: Failure | null;
  readonly told: {
    readonly completed: number;
    readonly mended: number;
    readonly ended: number;
  };
  // Its last look found a draft that failed, and it waits a little before the next session is ordered.
  readonly rests: boolean;
  // Another stack of the same change.
  readonly twin: 'none' | 'waits' | 'ready';
}

const HELD: Stood = {
  phase: 'held',
  tries: 0,
  session: 'none',
  left: false,
  old: false,
  lastLook: false,
  leftAlone: false,
  waited: false,
  slow: null,
  late: 0,
  ordered: 0,
  cost: 0,
  broke: [],
  briefed: [],
  layers: 'none',
  failure: null,
  told: { completed: 0, mended: 0, ended: 0 },
  rests: false,
  twin: 'none',
};

const isWorkedOn = ({ phase }: Stood): boolean =>
  phase === 'drafting' || phase === 'mending';

// A stack without a draft fails. One that has layers keeps them, and says that nothing mends them.
const givenUp = (now: Stood, failure: Failure): Stood =>
  now.phase === 'mending'
    ? {
        ...now,
        phase: 'ready',
        session: 'none',
        broke: [],
        told: { ...now.told, ended: now.told.ended + 1 },
      }
    : { ...now, phase: 'failed', session: 'none', failure };

// Every session costs twice as much as the one before, so a sum tells which ones were counted.
const priceOf = (session: number): number => 2 ** (session - 1);

const ordering = (now: Stood): Stood => ({
  ...now,
  session: 'open',
  left: false,
  old: false,
  // When nobody asked anew for a day, it is the last, with a day of its own.
  tries: now.leftAlone && now.waited ? MOST_TRIES : now.tries + 1,
  waited: now.waited && !now.leftAlone,
  leftAlone: false,
  ordered: now.ordered + 1,
  briefed: [...now.briefed, now.broke],
});

// What a lost server left is of no use: the try that found it asks for a session of its own.
const leftBehind = (now: Stood, isLast = false): Stood => ({
  ...now,
  session: 'none',
  left: false,
  tries: (isLast ? MOST_TRIES : now.tries) - 1,
  waited: true,
});

const taken = (before: Stood, found: 'open' | Settling): Stood => {
  // Only a session that gave a draft, good or bad, says what it cost.
  const now: Stood =
    found === 'the session drafts it' ||
    found === 'the session breaks the rules'
      ? { ...before, cost: before.cost + priceOf(before.ordered) }
      : before;

  switch (found) {
    case 'open':
      return now;
    case 'the session drafts it':
      return now.phase === 'mending'
        ? {
            ...now,
            phase: 'ready',
            session: 'none',
            broke: [],
            layers: 'mended',
            told: { ...now.told, mended: now.told.mended + 1 },
          }
        : {
            ...now,
            phase: 'ready',
            session: 'none',
            broke: [],
            layers: 'drafted',
            told: { ...now.told, completed: now.told.completed + 1 },
          };
    case 'no harness runs the session':
      return now.left && !now.lastLook
        ? leftBehind(now, true)
        : givenUp(now, 'not-generated');
    case 'the session breaks the rules':
    case 'the session fails': {
      const broke =
        found === 'the session breaks the rules'
          ? [
              'leaves h1 out',
              // A layer that failed is mended, never joined with another.
              ...(now.phase === 'mending'
                ? ['joins layers, leaving 1 where there were 2']
                : []),
            ]
          : now.broke;

      if (now.left && !now.lastLook) {
        return leftBehind({ ...now, broke });
      }
      if (now.lastLook) {
        return givenUp(now, 'no-draft-in-time');
      }

      return now.tries < MOST_TRIES
        ? { ...now, session: 'none', waited: false, broke, rests: true }
        : givenUp(
            now,
            found === 'the session fails' ? 'not-generated' : 'broke-rules',
          );
    }
  }
};

const read = (now: Stood, found: 'open' | Settling): Stood => {
  const settled = taken(now, found);

  // A slow server waits for what it saw running, also when it is done by now.
  return found === 'open' ? { ...settled, waited: true } : settled;
};

// A server that is not slow asks for the next one at once, where another try waits a little.
const readAndAsked = (now: Stood): Stood => {
  const settled = read(now, now.session === 'none' ? 'open' : now.session);

  return now.left && isWorkedOn(settled) && settled.session === 'none'
    ? { ...ordering(settled), waited: true }
    : settled;
};

// The server before did not come back in time. Its session is still the one to read. The day to wait for it starts with the first server that waits.
const followed = (now: Stood): Stood => ({
  ...now,
  left: true,
  tries: now.tries + 1,
  lastLook: now.waited && now.old,
  old: false,
});

const worked = (now: Stood): Stood => {
  if (!isWorkedOn(now) || now.slow?.holds === 'yes') {
    return now;
  }

  const isLost = now.slow?.holds === 'too long';
  const free: Stood =
    now.slow && isLost
      ? { ...now, slow: { ...now.slow, holds: 'no more' } }
      : now;

  // It was looked at for the last time already.
  if (now.lastLook) {
    return givenUp(free, 'no-draft-in-time');
  }
  if (isLost) {
    return now.tries === MOST_TRIES
      ? givenUp(free, 'not-generated')
      : readAndAsked(followed(free));
  }

  return now.session === 'none'
    ? { ...ordering(now), waited: true }
    : readAndAsked(now);
};

// Without the next look, which orders another session.
const lookedOnce = (now: Stood): Stood =>
  now.slow?.holds === 'too long'
    ? read(
        followed({ ...now, slow: { ...now.slow, holds: 'no more' } }),
        now.session === 'none' ? 'open' : now.session,
      )
    : read(now, now.session === 'none' ? 'open' : now.session);

const after = (before: Stood, step: Step): Stood | null => {
  const now: Stood = { ...before, rests: false };

  switch (step) {
    case 'someone looks at it':
      return now.phase === 'held' ? { ...now, phase: 'drafting' } : null;
    case 'a server works':
      return {
        ...worked(now),
        twin: now.twin === 'none' ? 'none' : 'ready',
      };
    case 'a server starts, and is slow': {
      // One that follows another that is slow finds it lost for good.
      const follows = now.slow?.holds === 'too long';

      if (
        !isWorkedOn(now) ||
        (now.slow && !follows) ||
        (follows && now.tries === MOST_TRIES) ||
        now.lastLook
      ) {
        return null;
      }

      const begun = follows
        ? followed(now)
        : now.session === 'none'
          ? ordering(now)
          : now;

      return begun.session === 'none'
        ? null
        : {
            ...begun,
            slow: {
              holds: 'yes',
              saw: begun.session,
            },
            twin: now.twin === 'none' ? 'none' : 'ready',
          };
    }
    case 'the slow server is done':
      // One that is back after a day, before any other server, is not followed.
      if (!now.slow || (now.slow.holds === 'too long' && now.old)) {
        return null;
      }

      return now.slow.holds === 'no more'
        ? { ...now, slow: null, late: now.late + 1 }
        : // The wait for the next try counts from when it started, so that is over by now.
          { ...read(now, now.slow.saw), slow: null, rests: false };
    case 'half an hour passes':
      return now.slow?.holds === 'yes'
        ? { ...now, slow: { ...now.slow, holds: 'too long' } }
        : null;
    case NO_SERVER_FOR_A_DAY:
      return now.slow?.holds === 'yes'
        ? { ...now, old: true, slow: { ...now.slow, holds: 'too long' } }
        : null;
    case LEFT_ALONE: {
      if (
        !isWorkedOn(now) ||
        now.slow?.holds === 'yes' ||
        now.lastLook ||
        now.twin === 'waits' ||
        now.session === 'none' ||
        (now.slow?.holds === 'too long' && now.tries === MOST_TRIES)
      ) {
        return null;
      }

      const looked = lookedOnce(now);

      return isWorkedOn(looked) && looked.session === 'none'
        ? { ...looked, leftAlone: true, rests: false }
        : null;
    }
    case 'a server is back, and hears first that the session drafted it':
    case 'a server is back, and hears first that the session failed':
      return now.old && now.slow?.holds === 'too long' && now.session === 'open'
        ? { ...now, session: HEARD_FIRST[step] }
        : null;
    case IN_THE_LAST_MINUTE: {
      if (now.slow?.holds !== 'yes' || now.session !== 'open') {
        return null;
      }

      const twin = now.twin === 'none' ? 'none' : 'ready';

      // Nothing wakes a stack that nobody waits for yet. On the last try or the last look nobody could follow the server. It keeps the stack until its half hour is over.
      return !now.waited || now.lastLook || now.tries === MOST_TRIES
        ? {
            ...now,
            session: 'the session drafts it',
            slow: { ...now.slow, holds: 'too long' },
            twin,
          }
        : {
            ...taken(now, 'the session drafts it'),
            slow: { ...now.slow, holds: 'no more' },
            twin,
          };
    }
    case DRAFTED_BETWEEN_TWO_LOOKS:
      return now.session === 'open' &&
        !now.lastLook &&
        (now.slow === null || now.slow.holds === 'no more')
        ? {
            ...taken(now, 'the session drafts it'),
            twin: now.twin === 'none' ? 'none' : 'ready',
          }
        : null;
    case SILENT_FOR_A_DAY:
      return now.session === 'open' &&
        (now.slow === null || now.slow.holds === 'no more')
        ? {
            ...givenUp(now, 'no-draft-in-time'),
            twin: now.twin === 'none' ? 'none' : 'ready',
          }
        : null;
    case 'a layer fails':
      return now.phase === 'ready' && now.told.mended + now.told.ended === 0
        ? {
            ...now,
            phase: 'mending',
            tries: 0,
            left: false,
            old: false,
            lastLook: false,
            waited: false,
          }
        : null;
    case 'the same change is stacked again, and looked at':
      return now.phase === 'ready' && now.twin === 'none'
        ? { ...now, twin: 'waits' }
        : null;
    case 'the session drafts it':
    case 'the session breaks the rules':
    case 'the session fails':
    case 'no harness runs the session':
      return now.session === 'open' ? { ...now, session: step } : null;
  }
};

// What was ordered before a stack kept the number of its session: every server that followed a lost one ordered another, and one that followed after the wait was over dropped it at the next look.
interface Before {
  readonly phase: Phase;
  readonly tries: number;
  readonly session: 'none' | 'open' | Settling;
  readonly waited: boolean;
  readonly old: boolean;
  readonly dropped: boolean;
  // No server was there for a day while it waited.
  readonly overdue: boolean;
  // lost: nobody holds it any more, and what the server that did brings is too late.
  readonly slow: {
    readonly holds: 'yes' | 'too long' | 'lost' | 'no more';
    readonly saw: 'open' | Settling;
  } | null;
  readonly drafts: number;
  readonly mends: number;
}

const BEFORE: Before = {
  phase: 'held',
  tries: 0,
  session: 'none',
  waited: false,
  old: false,
  dropped: false,
  overdue: false,
  slow: null,
  drafts: 0,
  mends: 0,
};

const wasWorkedOn = ({ phase }: Before): boolean =>
  phase === 'drafting' || phase === 'mending';

const endedBefore = (now: Before, phase: Phase): Before => ({
  ...now,
  phase: now.phase === 'mending' ? 'ready' : phase,
  session: 'none',
});

const orderedBefore = (now: Before): Before => ({
  ...now,
  session: 'open',
  tries: now.tries + 1,
  dropped: now.waited && now.old,
  overdue: false,
  old: false,
  drafts: now.drafts + (now.phase === 'mending' ? 0 : 1),
  mends: now.mends + (now.phase === 'mending' ? 1 : 0),
});

const readBefore = (now: Before, found: 'open' | Settling): Before => {
  switch (found) {
    case 'open':
      return { ...now, waited: true, dropped: now.dropped || now.overdue };
    case 'the session drafts it':
      return endedBefore(now, 'ready');
    case 'no harness runs the session':
      return endedBefore(now, 'failed');
    case 'the session breaks the rules':
    case 'the session fails':
      return now.tries < MOST_TRIES && !now.overdue
        ? { ...now, session: 'none', waited: false }
        : endedBefore(now, 'failed');
  }
};

const isLeft = ({ slow }: Before): boolean =>
  slow?.holds === 'too long' || slow?.holds === 'lost';

const workedBefore = (now: Before): Before => {
  if (!wasWorkedOn(now) || now.slow?.holds === 'yes') {
    return now;
  }
  if (now.dropped || (now.overdue && isLeft(now))) {
    return endedBefore(now, 'failed');
  }
  if (now.slow && isLeft(now)) {
    const over: Before = { ...now, slow: { ...now.slow, holds: 'no more' } };

    return now.tries === MOST_TRIES
      ? endedBefore(over, 'failed')
      : { ...orderedBefore(over), waited: true };
  }

  return now.session === 'none'
    ? { ...orderedBefore(now), waited: true }
    : readBefore(now, now.session);
};

const settledBefore = (now: Before, session: Settling): Before => ({
  ...now,
  session: now.session === 'none' ? 'none' : session,
  // It took the stack from a server that was only late. With no server there, nobody hears of it.
  slow:
    now.slow?.holds === 'too long' && now.waited && !now.old && wasWorkedOn(now)
      ? { ...now.slow, holds: 'lost' }
      : now.slow,
});

const before = (now: Before, step: Step): Before => {
  switch (step) {
    case 'someone looks at it':
      return now.phase === 'held' ? { ...now, phase: 'drafting' } : now;
    case 'a server works':
      return workedBefore(now);
    case 'a server starts, and is slow': {
      const follows = isLeft(now);

      if (
        !wasWorkedOn(now) ||
        (now.slow && !follows && now.slow.holds === 'yes')
      ) {
        return now;
      }
      if (
        now.dropped ||
        (follows && (now.overdue || now.tries === MOST_TRIES))
      ) {
        return { ...endedBefore(now, 'failed'), slow: null };
      }

      const begun =
        follows || now.session === 'none' ? orderedBefore(now) : now;

      return begun.session === 'none'
        ? begun
        : { ...begun, slow: { holds: 'yes', saw: begun.session } };
    }
    case 'the slow server is done':
      return now.slow?.holds === 'yes' || now.slow?.holds === 'too long'
        ? { ...readBefore(now, now.slow.saw), slow: null }
        : now.slow?.holds === 'lost'
          ? now
          : { ...now, slow: null };
    case 'half an hour passes':
      return now.slow?.holds === 'yes'
        ? { ...now, slow: { ...now.slow, holds: 'too long' } }
        : now;
    case NO_SERVER_FOR_A_DAY:
      return now.slow?.holds === 'yes'
        ? { ...now, old: true, slow: { ...now.slow, holds: 'too long' } }
        : now;
    case LEFT_ALONE: {
      const looked = workedBefore(now);

      return {
        ...looked,
        overdue: wasWorkedOn(looked) && looked.session === 'open',
      };
    }
    case 'a server is back, and hears first that the session drafted it':
    case 'a server is back, and hears first that the session failed':
      // Woken after the wait was over, it was given up at the next look.
      return {
        ...settledBefore(now, HEARD_FIRST[step]),
        dropped:
          now.dropped ||
          (wasWorkedOn(now) &&
            now.waited &&
            now.old &&
            now.slow?.holds === 'too long'),
      };
    case IN_THE_LAST_MINUTE: {
      if (now.slow?.holds !== 'yes') {
        return workedBefore(settledBefore(now, 'the session drafts it'));
      }

      const late = settledBefore(
        { ...now, slow: { ...now.slow, holds: 'too long' } },
        'the session drafts it',
      );

      return late.slow?.holds === 'lost' ? workedBefore(late) : late;
    }
    case DRAFTED_BETWEEN_TWO_LOOKS:
      return workedBefore(
        settledBefore(workedBefore(now), 'the session drafts it'),
      );
    case SILENT_FOR_A_DAY: {
      const looked = workedBefore(now);

      return wasWorkedOn(looked) && looked.session === 'open'
        ? endedBefore(looked, 'failed')
        : workedBefore(workedBefore(looked));
    }
    case 'a layer fails':
      return now.phase === 'ready'
        ? {
            ...now,
            phase: 'mending',
            tries: 0,
            waited: false,
            old: false,
            overdue: false,
          }
        : now;
    case 'the same change is stacked again, and looked at':
      return now;
    case 'the session drafts it':
    case 'the session breaks the rules':
    case 'the session fails':
    case 'no harness runs the session':
      return settledBefore(now, step);
  }
};

interface History {
  readonly start: Start;
  readonly steps: readonly Step[];
}

const stoodAfter = ({ start, steps }: History): Stood =>
  [...STARTS[start], ...steps].reduce<Stood>(
    (now, step) => after(now, step) ?? now,
    HELD,
  );

// The most sessions that may draft it, and mend it. When it was not mended before, nothing says how many that takes.
const mostAfter = ({ start, steps }: History) => {
  const { drafts, mends } = [...STARTS[start], ...steps].reduce(before, BEFORE);

  return { drafts, mends: mends === 0 ? MOST_TRIES : mends };
};

const MOST_STEPS = 5;

const histories = ALL_STARTS.flatMap((start) => {
  const from = (now: Stood, steps: readonly Step[]): readonly History[] => [
    { start, steps },
    ...(steps.length === MOST_STEPS
      ? []
      : STEPS.flatMap((step) => {
          const next = after(now, step);

          return next ? from(next, [...steps, step]) : [];
        })),
  ];

  return from(stoodAfter({ start, steps: [] }), []);
});

const FIVE_MINUTES = 5 * 60_000;

const HALF_A_MINUTE = 30_000;

// Two layers with one hunk in each.
const draftOf = (title: string): readonly DraftedCohort[] => [
  {
    kind: 'change',
    title: 'Sign messages',
    intent: 'Sign messages as their member',
    layers: ['a.ts', 'b.ts'].map((path, at) => ({
      title: `${title} ${at + 1}`,
      summary: 'Signs them',
      dependsOn: [],
      hunks: [{ hunk: `h${at + 1}` }],
      notes: [{ path, note: 'Why it changes' }],
      questions: [],
    })),
  },
];

const FOUND: Readonly<
  Record<
    Settling,
    (redrafting: boolean, usage: ModelCall) => GeneratedChangeStack
  >
> = {
  'the session drafts it': (redrafting, usage) => ({
    status: 'drafted',
    cohorts: draftOf(redrafting ? 'mended' : 'drafted'),
    usage,
  }),
  // It leaves out the change of one file.
  'the session breaks the rules': (_, usage) => ({
    status: 'drafted',
    cohorts: draftOf('broken').map((each) => ({
      ...each,
      layers: each.layers.slice(1),
    })),
    usage,
  }),
  'the session fails': () => ({
    status: 'failed',
    failure: SessionFailure.of('run-failed'),
  }),
  'no harness runs the session': () => ({
    status: 'failed',
    failure: SessionFailure.of('no-harness'),
  }),
};

const callOf = (session: number): ModelCall => ({
  inputTokens: 1,
  outputTokens: 1,
  cost: { amount: priceOf(session), currency: 'USD' },
});

const isSettling = (step: Step): step is Settling => step in FOUND;

const countOf = (
  observations: readonly Observation[],
  checkpoint: string,
): number => {
  const value = seen(observations, checkpoint);

  return typeof value === 'number' ? value : Number.NaN;
};

const FIRST = ChangeStackId.of('stack_1');

oracleProperty({
  id: 'change-review-stack-drafting',
  law: {
    statement:
      'A change stack is drafted once someone looks at it, in at most four tries, each ordered once and told what the last draft broke, and never in more sessions than when each server ordered its own. The first draft that keeps the rules gives it its layers, and that is told once. Without one it fails, at once when no harness can run a session. A layer that fails gets the stack drafted again in the same way; when nothing mends it, the layers stay and that is told once. A server that does not come back within half an hour, or whose session is done in its last minute, is followed by another, at the cost of one try, that reads the same session: none is ordered twice, what a draft cost is counted once, and what the first server brings later changes nothing. When the session it left failed or broke the rules, that same try orders another one at once. One that no harness could run gets one more at the most, and so does one that no server was there to order for a day. The stack waits a day for a session, from the first time a server finds it running: then it is read a last time, a good draft is used, and without one the stack is given up. A server that nobody followed is never turned away. Another stack of the same change takes the layers and needs no session. Between a draft that failed and the session that follows, and at no other time, the page says that it is tried again.',
    authority:
      "work-change-stacks.service.spec.ts and change-stack.aggregate.spec.ts: 'drafts again' in a new round, 'broke-rules' and 'not-generated' once the attempts run out, and the layers of a stack stay when its redraft fails. pending-job.vo.ts holds the four attempts and the half hour. That late servers change nothing is the promise of the version of a stack.",
    limits:
      'One stack of two layers and a second one of the same change, with one slow server at a time, up to five steps from each of ten starts, mostly five minutes apart; every read builds the stack from its rows. A server that comes back after a day before any other is left out. How much of a day is left to wait when a server is lost is in drafting-job.vo.spec.ts, also that a session ordered anew after the day is over, but less than a day after it was decided, is looked at once and given up. Rows that an old server left, without the number of the session, are not here: one that waited for a second or later session when no server was there for a day gets one session more. When a job is woken early or loses its database is in job-loop.spec.ts and pending-job.vo.spec.ts. What a check runs and when it asks for a redraft is in change-review-stack-checks. A stack whose fourth try or last look is cut off is given up without a look at its session, so what that one cost is not counted; nor is the cost of a session that gave no draft. That a stack says when it waits for a runner, a hold or the draft of another one is in stack-waits.service.spec.ts and held-stacks.spec.ts. The rule for the number of sessions before is written here, and was held against the code before.',
  },
  owns: [
    'src/contexts/change-review/domain/aggregates/change-stack.aggregate.ts#ChangeStack.leaseJob',
    'src/contexts/change-review/domain/aggregates/change-stack.aggregate.ts#ChangeStack.scheduleRetry',
    'src/contexts/change-review/domain/aggregates/change-stack.aggregate.ts#ChangeStack.settleUndrafted',
    'src/contexts/change-review/domain/aggregates/change-stack.aggregate.ts#ChangeStack.retryForBrokenRules',
    'src/contexts/change-review/domain/aggregates/change-stack.aggregate.ts#ChangeStack.requestRedraft',
    'src/contexts/change-review/domain/aggregates/change-stack.aggregate.ts#ChangeStack.redrafted',
    'src/contexts/change-review/domain/aggregates/change-stack.aggregate.ts#ChangeStack.stopRedrafting',
    'src/contexts/change-review/domain/aggregates/change-stack.aggregate.ts#ChangeStack.reusedFrom',
    'src/contexts/change-review/application/services/work-change-stacks.service.ts#WorkChangeStacks.processDue',
    'src/contexts/change-review/application/services/stack-waits.service.ts#StackWaits.of',
  ],
  histories,
  label: ({ start, steps }) =>
    [`${start}:`, steps.join('; ') || 'nothing more'].join(' '),
  model: (history) => {
    const {
      phase,
      failure,
      layers,
      late,
      ordered,
      briefed,
      cost,
      told,
      rests,
      twin,
    } = stoodAfter(history);

    return {
      stands: { phase, failure },
      layers: layers === 'none' ? [] : [`${layers} 1`, `${layers} 2`],
      late,
      ordered,
      most: mostAfter(history),
      briefed,
      cost,
      told,
      // One with layers shows those meanwhile.
      says: phase === 'drafting' && rests ? 'next-try' : null,
      twin,
    };
  },
  driver: noting(async ({ start, steps }, observe) => {
    let time = Date.UTC(2026, 11, 16, 10);
    const clock = { now: () => new Date(time), sleep: async () => undefined };
    const stacks = stacksInMemory();
    const sessions: {
      key: string;
      round: DraftingRound;
      settled: Settling | null;
    }[] = [];
    const briefed: (readonly string[])[] = [];
    const slow = { starts: false, since: 0, isDone: () => undefined as void };
    let slowServer: WorkChangeStacks | null = null;

    const keyOf = ({ stackId, redrafting, attempt }: DraftingRound) =>
      `${stackId.value} ${redrafting ? 'mends' : 'drafts'} ${attempt}`;
    const generator: ChangeStackGeneratorPort = {
      generate: async ({ round, problems }) => {
        const key = keyOf(round);
        const at = sessions.findIndex((each) => each.key === key);
        const session = itemAt(sessions, at);

        if (!session) {
          sessions.push({ key, round, settled: null });
          briefed.push(problems.map((each) => each.message));
        }

        const found = session?.settled
          ? FOUND[session.settled](round.redrafting, callOf(at + 1))
          : SESSION_WAITING;

        if (slow.starts) {
          slow.starts = false;
          await new Promise<void>((resolve) => {
            slow.isDone = resolve;
          });
        }

        return found;
      },
    };
    const telemetry = telemetryInMemory();
    const late = () =>
      telemetry.counted.filter(
        (each) => each.attributes?.['spotlight.job.outcome'] === 'stale',
      ).length;
    const checked = () =>
      partial<StackCheck>({
        id: StackCheckId.first(FIRST),
        request: CheckRequest.of('npm test', null),
        outcome: {
          status: 'checked',
          skip: null,
          whole: null,
          checkedAt: clock.now(),
          layers: [
            {
              step: LayerId.of('c1.l1'),
              passed: false,
              output: 'It fails.',
              durationMs: 1,
            },
          ],
        },
      });
    const checks = partial<StackCheckRepository>({
      find: async (id) =>
        id.equals(StackCheckId.first(FIRST)) ? checked() : null,
    });
    const aServer = () =>
      new WorkChangeStacks(
        stacks.repository,
        checks,
        { inTransaction: (work) => work() },
        new GenerateChangeStack(
          stacks.repository,
          generator,
          partial<DiffReaderPort>({}),
          partial<CodeReading>({}),
          partial<SymbolIndexerPort>({}),
          { stackingFor: (_, work) => work() },
          { generate: () => 'unused' },
          clock,
          SILENT,
        ),
        new RedraftChangeStack(stacks.repository, generator, clock, SILENT),
        clock,
        SILENT,
        { report: () => undefined },
        telemetry,
      );
    const server = aServer();
    const held = new HeldStacks(stacks.repository, partial<WorkPort>({}));
    const wakes = new WakeSessionWaits(
      {
        roundOf: ({ key }) => {
          const ran = sessions.find((each) => each.key === key);

          return ran ? { of: 'drafting', round: ran.round } : null;
        },
      },
      stacks.repository,
      partial<QuestionAnswerRepository>({}),
      { inTransaction: (work) => work() },
      clock,
    );
    let isAnyServerThere = true;
    const settle = async (settled: Settling) => {
      const latest = itemAt(sessions, sessions.length - 1);

      if (latest) {
        latest.settled = settled;
      }
      if (latest && isAnyServerThere) {
        await wakes.settled({ purpose: 'drafting', key: latest.key });
      }
    };
    // Twice, as a stack can be due again at once.
    const looked = async () => {
      for (const _ of ['once', 'and again']) {
        await server.processDue();
        await server.idle();
      }
    };
    const shown = async (id: ChangeStackId) => {
      const stack = await stacks.repository.find(id);

      if (!stack) {
        throw new Error(`no ${id.value}`);
      }
      return stack;
    };

    await stacks.repository.add(begunStack(FIRST.value, clock.now()));

    for (const step of [...STARTS[start], ...steps]) {
      time += FIVE_MINUTES;

      if (isSettling(step)) {
        await settle(step);
        continue;
      }

      switch (step) {
        case 'someone looks at it':
          await held.viewed([FIRST]);
          break;
        case 'a server works':
          isAnyServerThere = true;
          await looked();
          break;
        case 'a server starts, and is slow':
          isAnyServerThere = true;
          slow.starts = true;
          slow.since = time;
          slowServer = aServer();
          await slowServer.processDue();
          // Until it holds the stack and has done all else it found.
          await setImmediate();
          slow.starts = false;
          break;
        case 'the slow server is done':
          slow.isDone();
          await slowServer?.idle();
          break;
        case 'half an hour passes':
          time += JOB_LEASE_MS;
          break;
        case 'a server is back, and hears first that the session drafted it':
        case 'a server is back, and hears first that the session failed':
          isAnyServerThere = true;
          await settle(HEARD_FIRST[step]);
          break;
        case IN_THE_LAST_MINUTE:
          time = slow.since + JOB_LEASE_MS - HALF_A_MINUTE;
          await settle('the session drafts it');
          await looked();
          break;
        case NO_SERVER_FOR_A_DAY:
          isAnyServerThere = false;
          time += MAX_WAIT_MS + JOB_LEASE_MS;
          break;
        case LEFT_ALONE:
          isAnyServerThere = true;
          await server.processDue();
          await server.idle();
          isAnyServerThere = false;
          time += MAX_WAIT_MS + JOB_LEASE_MS;
          break;
        case DRAFTED_BETWEEN_TWO_LOOKS:
          await looked();
          time += HALF_A_MINUTE;
          await settle('the session drafts it');
          await looked();
          break;
        case SILENT_FOR_A_DAY:
          await looked();
          time += MAX_WAIT_MS;
          await looked();
          time += FIVE_MINUTES;
          await looked();
          break;
        case 'a layer fails':
          await stacks.repository.save((await shown(FIRST)).requestRedraft());
          break;
        case 'the same change is stacked again, and looked at': {
          const again = begunStack('stack_2', clock.now(), stacks.all());

          await stacks.repository.add(again);
          await held.viewed([again.id]);
        }
      }
    }

    const stack = await shown(FIRST);
    const waits = new StackWaits(
      stacks.repository,
      { of: async () => null },
      { heldFor: async () => new Map() },
      clock,
    );
    const says = await waits.of({
      id: FIRST.value,
      state: stack.state,
      runId: null,
    });
    const twin = stacks.all().find((each) => !each.id.equals(FIRST));
    const told = (kind: string) =>
      stacks.events.filter(
        (each) =>
          each.kind === kind && JSON.stringify(each).includes(FIRST.value),
      ).length;

    observe('stands', {
      phase:
        stack.state === 'generating'
          ? stack.held
            ? 'held'
            : 'drafting'
          : stack.redrafting
            ? 'mending'
            : stack.state,
      failure: stack.failure,
    });
    observe(
      'layers',
      stack.cohorts.flatMap((each) => each.layers).map((each) => each.title),
    );
    observe('says', says?.reason ?? null);
    observe('late', late());
    observe('ordered', sessions.length);
    observe('drafts', sessions.filter((each) => !each.round.redrafting).length);
    observe('mends', sessions.filter((each) => each.round.redrafting).length);
    observe(
      'cost',
      stack.usage.costs.reduce((sum, each) => sum + each.amount, 0),
    );
    observe('briefed', briefed);
    observe('told', {
      completed: told('change-stack.completed'),
      mended: told('change-stack.redrafted'),
      ended: told('change-stack.redrafting-ended'),
    });
    observe(
      'twin',
      twin ? (twin.state === 'generating' ? 'waits' : twin.state) : 'none',
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'stands',
      'it stands where its sessions brought it',
      seen(observations, 'stands'),
      expected.stands,
    ) ??
    differs(
      'layers',
      'its layers are those of the draft it took',
      seen(observations, 'layers'),
      expected.layers,
    ) ??
    differs(
      'ordered',
      'no session more than the rule orders',
      seen(observations, 'ordered'),
      expected.ordered,
    ) ??
    differs(
      'drafts',
      'never more sessions than before it kept their number',
      seen(observations, 'drafts'),
      Math.min(countOf(observations, 'drafts'), expected.most.drafts),
    ) ??
    differs(
      'mends',
      'never more sessions than before it kept their number',
      seen(observations, 'mends'),
      Math.min(countOf(observations, 'mends'), expected.most.mends),
    ) ??
    differs(
      'late',
      'a server brings something too late only after another one took over',
      seen(observations, 'late'),
      expected.late,
    ) ??
    differs(
      'cost',
      'what a session cost is counted once',
      seen(observations, 'cost'),
      expected.cost,
    ) ??
    differs(
      'briefed',
      'the next session is told what the last draft broke',
      seen(observations, 'briefed'),
      expected.briefed,
    ) ??
    differs(
      'told',
      'each turn is told once',
      seen(observations, 'told'),
      expected.told,
    ) ??
    differs(
      'says',
      'it says that it is tried again only while it waits for that',
      seen(observations, 'says'),
      expected.says,
    ) ??
    differs(
      'twin',
      'the same change takes its layers',
      seen(observations, 'twin'),
      expected.twin,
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
      name: 'it is drafted unasked',
      law: 'it stands where its sessions brought it',
      history: { enumerated: 0 },
      corrupt: saying('stands', { phase: 'drafting', failure: null }),
    },
    {
      name: 'layers from nowhere',
      law: 'its layers are those of the draft it took',
      history: { enumerated: 0 },
      corrupt: saying('layers', ['drafted 1']),
    },
    {
      name: 'a session too many',
      law: 'no session more than the rule orders',
      history: { enumerated: 0 },
      corrupt: saying('ordered', 9),
    },
    {
      name: 'more sessions than before',
      law: 'never more sessions than before it kept their number',
      history: { enumerated: 0 },
      corrupt: saying('drafts', 9),
    },
    {
      name: 'a next try nobody waits for',
      law: 'it says that it is tried again only while it waits for that',
      history: { enumerated: 0 },
      corrupt: saying('says', 'next-try'),
    },
    {
      name: 'a server turned away for nothing',
      law: 'a server brings something too late only after another one took over',
      history: { enumerated: 0 },
      corrupt: saying('late', 1),
    },
    {
      name: 'told of what nothing broke',
      law: 'the next session is told what the last draft broke',
      history: { enumerated: 0 },
      corrupt: saying('briefed', [['leaves h1 out']]),
    },
    {
      name: 'a cost from nowhere',
      law: 'what a session cost is counted once',
      history: { enumerated: 0 },
      corrupt: saying('cost', 1),
    },
    {
      name: 'told twice',
      law: 'each turn is told once',
      history: { enumerated: 0 },
      corrupt: saying('told', { completed: 2, mended: 0, ended: 0 }),
    },
    {
      name: 'the same change fails',
      law: 'the same change takes its layers',
      history: { enumerated: 0 },
      corrupt: saying('twin', 'failed'),
    },
  ],
});
