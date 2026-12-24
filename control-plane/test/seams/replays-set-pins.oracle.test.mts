// Which accepted change the judge compares a held run's replays with, after the set's refreshes.
//
//   pinned to its own work, now sent back, a later run accepted  // → pinned to the later run's work
//   the same, but the run asked a person as well                 // → let go
import {
  REPLAY_SET_SIZE,
  type ReplaySet,
} from '@replays/domain/aggregates/replay-set.aggregate';
import { NOW } from '@replays/domain/replays.fake-spec';
import type { OriginalOutcome } from '@replays/domain/services/composition';
import { refreshOf } from '@replays/domain/services/replay-set-refresh';
import { acceptedOf } from '@replays/domain/value-objects/accepted-reference.fake-spec';
import { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import { SetUsers } from '@replays/domain/value-objects/set-users.vo';
import type { UnreplayableReason } from '@replays/domain/value-objects/unreplayable-reason';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import {
  aSetWith,
  DAY_MS,
  entryOf,
  referencesOf,
  replayable,
  taskOf,
} from './replay-set-runs';

const RUN = 'the_run';
const LATER = 'a_later_run';

interface Work {
  readonly run: typeof RUN | typeof LATER;
  readonly stacks: readonly string[];
}

const WORKS = {
  'its own work': { run: RUN, stacks: ['own'] },
  'its own work, with no stacks': { run: RUN, stacks: [] },
  'a later run’s work': { run: LATER, stacks: ['later'] },
  'a later run’s work, with no stacks': { run: LATER, stacks: [] },
} as const satisfies Record<string, Work>;

type Pin = keyof typeof WORKS;

const PINS: readonly Pin[] = [
  'its own work',
  'its own work, with no stacks',
  'a later run’s work',
  'a later run’s work, with no stacks',
];

const TROUBLES = [
  'nothing',
  'it is too old',
  'its task is blamed',
  'it was a later round',
  'it went on with a person’s answer',
  'its archive is gone',
  'its task was deleted',
  'a file of its briefing is gone',
  'the line has a repository it ran without',
] as const;

interface History {
  readonly pin: Pin;
  // Whether the judge can still read that work.
  readonly readable: boolean;
  readonly acceptedNow: Pin | null;
  readonly outcome: OriginalOutcome;
  readonly trouble: (typeof TROUBLES)[number];
  // Beside one other run, or in a full set with a newer run waiting for a place.
  readonly full: boolean;
}

interface Held {
  readonly name: string;
  readonly comparedWith: string;
  readonly stacks: readonly string[];
}

const neighbours = (full: boolean): readonly string[] =>
  Array.from(
    { length: full ? REPLAY_SET_SIZE - 1 : 1 },
    (_, at) => `beside_${at}`,
  );

const NEWER = 'waiting';

const accepted = (name: string): Held => ({
  name,
  comparedWith: `accepted_${name}`,
  stacks: [],
});

const referenceOf = (pin: Pin): AcceptedReference =>
  AcceptedReference.of({
    run: RunId.of(WORKS[pin].run),
    stacks: WORKS[pin].stacks,
  });

const REASONS: Partial<Record<History['trouble'], UnreplayableReason>> = {
  'it went on with a person’s answer': 'asked-a-person',
  'its archive is gone': 'archive-gone',
  'its task was deleted': 'task-gone',
  'a file of its briefing is gone': 'attachments-gone',
  'the line has a repository it ran without': 'repository-missing',
};

const LETS_GO: readonly History['trouble'][] = [
  'it is too old',
  'its task is blamed',
  'it was a later round',
  'it went on with a person’s answer',
  'its archive is gone',
  'its task was deleted',
];

oracleProperty({
  id: 'replays-set-pins',
  law: {
    statement:
      'A run the set holds stays pinned to the accepted change it came in with. Only three things pin it to the change accepted now: the judge can no longer read the one it is pinned to; it was pinned with no stacks and there are some now; or it was pinned to its own work, people sent that back, and a later run’s work was accepted. Being pinned again saves no run from leaving: one that is too old, blamed, a later round, that went on with a person’s answer, or whose archive or task is gone goes, and so does one with no accepted change now. The next refresh changes nothing more.',
    authority:
      "replay-set-refresh.ts, at repinsOf: 'An entry re-pins when its pinned reference gives the judge nothing, when it was pinned with no stacks and its run has some now, or when it was pinned to its own work and is now on the sent-back side', and at RETIRING_REASONS: 'Kept runs that can never be replayed again, whatever the line becomes.' replay-set.aggregate.spec.ts: 'pins each run to the accepted change it had when added, and keeps that pin through later refreshes'.",
    limits:
      'One run is pinned again at a time. The question the judge asks is in plain tests. Its place among the others is not promised, only the others’ own order.',
  },
  owns: [
    'src/contexts/replays/domain/services/replay-set-refresh.ts#repinsOf',
    'src/contexts/replays/domain/services/replay-set-refresh.ts#refreshOf',
    'src/contexts/replays/domain/aggregates/replay-set.aggregate.ts#ReplaySet.refresh',
  ],
  histories: PINS.flatMap((pin) =>
    [true, false].flatMap((readable) =>
      [...PINS, null]
        // Work accepted now can be read.
        .filter((acceptedNow) => readable || acceptedNow !== pin)
        .flatMap((acceptedNow) =>
          (['accepted', 'sent-back', 'failed'] as const).flatMap((outcome) =>
            TROUBLES.flatMap((trouble) =>
              [false, true].map((full): History => ({
                pin,
                readable,
                acceptedNow,
                outcome,
                trouble,
                full,
              })),
            ),
          ),
        ),
    ),
  ),
  label: ({ pin, readable, acceptedNow, outcome, trouble, full }) =>
    `pinned to ${pin}${readable ? '' : ', which cannot be read'}; accepted now: ${acceptedNow ?? 'nothing'}; ${outcome}; against it: ${trouble}; ${full ? 'a full set' : 'a set with room'}`,
  resolve: (history: History) => history,
  model: ({ pin, readable, acceptedNow, outcome, trouble, full }) => {
    const beside = neighbours(full).map(accepted);
    const now: Work | null = acceptedNow && WORKS[acceptedNow];

    if (now === null || LETS_GO.includes(trouble)) {
      const held = [...beside, accepted(NEWER)];

      return { run: null, others: held, nextTime: 'nothing changes' };
    }

    const was: Work = WORKS[pin];
    const again =
      !readable ||
      (was.stacks.length === 0 && now.stacks.length > 0) ||
      (outcome === 'sent-back' && was.run === RUN && now.run === LATER);
    const work = again ? now : was;

    return {
      run: { name: RUN, comparedWith: work.run, stacks: work.stacks },
      others: full ? beside : [...beside, accepted(NEWER)],
      nextTime: 'nothing changes',
    };
  },
  driver: noting((history, observe) => {
    const beside = neighbours(history.full);
    const endedAt = new Date(
      NOW.getTime() - (history.trouble === 'it is too old' ? 91 : 40) * DAY_MS,
    );
    const besideRuns = beside.map((name, at) => ({
      name,
      endedAt: new Date(NOW.getTime() - (at + 1) * DAY_MS),
    }));
    const waiting = { name: NEWER, endedAt: NOW };
    const reason = REASONS[history.trouble] ?? null;
    const names = [RUN, NEWER, ...beside];
    const refreshed = (set: ReplaySet, at: Date, readable: boolean) =>
      set.refresh(
        refreshOf(
          set,
          {
            // The runs it holds ended before those a refresh picks from.
            recent: [replayable(waiting)],
            held: [
              replayable(
                { name: RUN, endedAt },
                { unreplayableReason: reason, reason },
              ),
              ...besideRuns.map((each) => replayable(each)),
            ],
          },
          {
            outcomes: new Map<string, OriginalOutcome>([
              ...names.map((name) => [name, 'accepted'] as const),
              [RUN, history.outcome],
            ]),
            references: new Map([
              ...referencesOf([NEWER, ...beside]),
              ...(history.acceptedNow
                ? [[RUN, referenceOf(history.acceptedNow)] as const]
                : []),
            ]),
            firstRuns: new Set(
              names.filter(
                (name) =>
                  name !== RUN || history.trouble !== 'it was a later round',
              ),
            ),
            unresolved: new Set(readable ? [] : [RUN]),
          },
          at,
          new Set(
            history.trouble === 'its task is blamed' ? [taskOf(RUN).value] : [],
          ),
        ),
        at,
        SetUsers.none(),
      );
    const heldIn = (set: ReplaySet): readonly Held[] =>
      set.entries.map((each) => ({
        name: each.runId.value,
        comparedWith: each.reference.run.value,
        stacks: each.reference.stacks,
      }));

    const once = refreshed(
      aSetWith(
        [
          entryOf({ name: RUN, endedAt }, endedAt, referenceOf(history.pin)),
          ...besideRuns.map((each) =>
            entryOf(each, each.endedAt, acceptedOf(RunId.of(each.name))),
          ),
        ],
        endedAt,
      ),
      NOW,
      history.readable,
    );
    const held = heldIn(once);

    once.pullEvents();

    const twice = refreshed(once, new Date(NOW.getTime() + 1), true);

    observe('held', {
      run: held.find((each) => each.name === RUN) ?? null,
      others: held.filter((each) => each.name !== RUN),
      nextTime:
        twice.pullEvents().length === 0 ? 'nothing changes' : heldIn(twice),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'held',
      'each run is compared with the right change',
      seen(observations, 'held'),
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
      name: 'it lets the run go',
      law: 'each run is compared with the right change',
      history: { enumerated: 0 },
      corrupt: saying('held', { run: null }),
    },
  ],
});
