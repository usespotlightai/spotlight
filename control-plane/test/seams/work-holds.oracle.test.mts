// What a hold keeps while a person works on a task, and what it says once the line resumes.
//
//   held from run 1, turn 2, line resumes, saying nothing  // → its turn is run 2, and it counts as not right
//   held for a chat, line resumes, saying nothing          // → no turns, and it counts as exploring
//   held, a move waits, line resumes                       // → the move is no longer kept by the hold
//   held at Build, a move to Build                         // → refused
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { Hold } from '@work/domain/entities/hold.entity';
import { InvalidHoldTransitionError } from '@work/domain/exceptions/invalid-hold-transition.error';
import { HoldRights } from '@work/domain/services/hold-rights';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { DeferredMove } from '@work/domain/value-objects/deferred-move.vo';
import type { HoldEnd } from '@work/domain/value-objects/hold-end';
import { HoldId } from '@work/domain/value-objects/hold-id.vo';
import type { HoldVerdict } from '@work/domain/value-objects/hold-verdict';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

import { noting, saying, seen, upToFourSteps } from './histories';

const at = (minute: number) => new Date(Date.UTC(2026, 8, 29, 12, minute));

const ADA = UserId.of('user_ada');
const BOB = UserId.of('user_bob');
const HELD_FROM = 'run_1';

const HELD = ['from a run', 'before any run', 'for a chat'] as const;

type Held = (typeof HELD)[number];

const STEPS = [
  'run 1 is a turn',
  'run 2 is a turn',
  'run 3 is a turn',
  'a move to Review waits',
  'a move to Ship waits',
  'a move to Build waits',
  'continues, not right',
  'moves on, exploring',
  'finishes, saying nothing',
  'ends before it started',
] as const;

type Step = (typeof STEPS)[number];

interface State {
  readonly refused: boolean;
  readonly turns: readonly string[];
  readonly move: string | null;
  readonly end: string | null;
  readonly verdict: string;
}

const TURNS: Partial<Record<Step, string>> = {
  'run 1 is a turn': HELD_FROM,
  'run 2 is a turn': 'run_2',
  'run 3 is a turn': 'run_3',
};
const MOVES: Partial<Record<Step, string>> = {
  'a move to Review waits': 'review',
  'a move to Ship waits': 'ship',
  'a move to Build waits': 'build',
};

// Every other step that ends the hold would do so before it started.
const ENDS: Partial<
  Record<Step, { readonly end: HoldEnd; readonly verdict: HoldVerdict | null }>
> = {
  'continues, not right': { end: 'continue', verdict: 'not-right' },
  'moves on, exploring': { end: 'move-on', verdict: 'exploring' },
  'finishes, saying nothing': { end: 'finish', verdict: null },
};

const BEGUN: State = {
  refused: false,
  turns: [],
  move: null,
  end: null,
  verdict: 'not-right',
};

// What the rule says of one step.
const after =
  (held: Held) =>
  (state: State, step: Step): State => {
    const kept = { ...state, refused: false };
    const refused = { ...state, refused: true };
    const turn = TURNS[step];
    const move = MOVES[step];

    if (state.end !== null) {
      return refused;
    }
    if (turn !== undefined) {
      return held === 'for a chat' ||
        (held === 'from a run' && turn === HELD_FROM)
        ? refused
        : { ...kept, turns: [...new Set([...state.turns, turn])] };
    }
    if (move !== undefined) {
      return move === 'build' ? refused : { ...kept, move };
    }

    const ending = ENDS[step];

    if (
      ending === undefined ||
      (held === 'for a chat' && ending.verdict === 'not-right')
    ) {
      return refused;
    }

    return {
      ...kept,
      move: null,
      end: ending.end,
      verdict:
        ending.verdict ?? (held === 'for a chat' ? 'exploring' : 'not-right'),
    };
  };

interface History {
  readonly held: Held;
  readonly steps: readonly Step[];
}

const HISTORIES: readonly History[] = HELD.flatMap((held) =>
  upToFourSteps(STEPS, BEGUN, after(held)).map((steps) => ({ held, steps })),
);

const started = (held: Held): Hold => {
  const input = {
    id: HoldId.of('hold_1'),
    by: ADA,
    stationId: StationId.of('build'),
    at: at(0),
  };

  return held === 'for a chat'
    ? Hold.forChat({ ...input, chat: ChatId.of('chat_1') })
    : Hold.start({
        ...input,
        from: held === 'from a run' ? RunId.of(HELD_FROM) : null,
      });
};

const taken = (hold: Hold, step: Step, minute: number): Hold => {
  const turn = TURNS[step];
  const move = MOVES[step];

  if (turn !== undefined) {
    return hold.withTurn(RunId.of(turn));
  }
  if (move !== undefined) {
    return hold.holdingMove(DeferredMove.moveTo(StationId.of(move)));
  }

  const ending = ENDS[step];

  return hold.ended({
    end: ending?.end ?? 'continue',
    verdict: ending ? ending.verdict : 'exploring',
    turnHeads: [],
    at: at(ending ? minute : -1),
  });
};

const MEMBER = TeamStanding.of({
  seesTeam: true,
  actsOnTeam: true,
  memberOfTeam: true,
});
const ONLOOKER = TeamStanding.of({
  seesTeam: true,
  actsOnTeam: false,
  memberOfTeam: false,
});

const statedBy = (hold: Hold, refused: boolean) => ({
  refused,
  turns: hold.turns.map((each) => each.value),
  move: hold.heldMove?.to.value ?? null,
  end: hold.end,
  verdict: hold.verdict,
});

const LAWS = {
  states: 'it keeps its turns and the move that waits until it ends once',
  ended: 'it knows when it ended, and only once it has',
  rights:
    'a chat alone works on what it holds, and its person alone ends that, also by losing access',
} as const;

const rightsOf = (person: boolean) => ({
  drivenByAMember: person,
  drivenByAnOnlooker: false,
  drivenByItsPerson: person,
  endableByItsPerson: true,
  endableByAnother: person,
  endedByItsPerson: true,
  endedByAnother: person,
  endedByItsPersonLookingOn: false,
  endedByAnotherLookingOn: false,
  endsWithAccessOfItsPerson: !person,
  endsWithAccessOfAnother: false,
  turnsFromAPerson: person,
  turnsFromTheWorld: false,
  turnsFromAStation: false,
});

oracleProperty({
  id: 'work-holds',
  law: {
    statement:
      'While a hold is open it counts each run that a person drove as one turn, in order, but never the line’s run that it was held from. It keeps the newest move of the line that waits, but none to the station that it is at. It ends once, and not before it started: then it forgets the move, and takes no turn and no move. It counts against the line unless the person says that they were exploring. A hold for an agent chat has no turns, because the chat does the work, and never counts against the line. People who act on the team’s tasks drive and end a hold of a person; nobody drives one for a chat, and only the person of the chat ends it, and that only while they act on the team’s tasks. So a hold for a chat ends with the access of its person, and no other hold does. A refused step changes nothing.',
    authority:
      "hold.entity.spec.ts: 'counts a run once as its turn', 'forgets the move it held when it ends, and keeps the new verdict and the commits', 'takes no turn, holds no move and does not end again once it has ended', 'does not count the line run it held from as a turn', 'holds no move to the station it is at', 'does not end before it started', 'starts as not right', 'takes no turns, because the chat does the work' and 'ends as exploring, and never counts against the line'; hold-rights.spec.ts. Owner, 2026-12-29: when a member is suspended, Spotlight releases the tasks that they hold from a private chat.",
    limits:
      'One hold on its own: which messages start one and where its task goes afterwards are laws of the task.',
  },
  owns: [
    'src/contexts/work/domain/entities/hold.entity.ts#Hold.withTurn',
    'src/contexts/work/domain/entities/hold.entity.ts#Hold.holdingMove',
    'src/contexts/work/domain/entities/hold.entity.ts#Hold.ended',
    'src/contexts/work/domain/entities/hold.entity.ts#Hold.takesTurnsFrom',
    'src/contexts/work/domain/services/hold-rights.ts#HoldRights',
  ],
  histories: HISTORIES,
  label: ({ held, steps }) => [`held ${held}`, ...steps].join('; '),
  model: ({ held, steps }) => {
    const states = steps.reduce<readonly State[]>(
      (all, step) => [...all, after(held)(all[all.length - 1] ?? BEGUN, step)],
      [],
    );
    const ended = states.findIndex((each) => each.end !== null);

    return {
      states,
      ended: ended === -1 ? null : at(ended + 1).toISOString(),
      rights: rightsOf(held !== 'for a chat'),
    };
  },
  driver: noting<History>(({ held, steps }, observe) => {
    let hold = started(held);

    observe(
      'states',
      steps.map((step, index) => {
        try {
          hold = taken(hold, step, index + 1);

          return statedBy(hold, false);
        } catch (thrown) {
          if (thrown instanceof InvalidHoldTransitionError) {
            return statedBy(hold, true);
          }
          throw thrown;
        }
      }),
    );
    observe('ended', hold.endedAt?.toISOString() ?? null);
    observe('rights', {
      drivenByAMember: hold.drivenBy({ person: BOB, team: MEMBER }),
      drivenByAnOnlooker: hold.drivenBy({ person: ADA, team: ONLOOKER }),
      drivenByItsPerson: hold.drivenBy({ person: ADA, team: MEMBER }),
      endableByItsPerson: hold.endableBy(ADA),
      endableByAnother: hold.endableBy(BOB),
      endedByItsPerson: HoldRights.ends(hold, { person: ADA, team: MEMBER }),
      endedByAnother: HoldRights.ends(hold, { person: BOB, team: MEMBER }),
      endedByItsPersonLookingOn: HoldRights.ends(hold, {
        person: ADA,
        team: ONLOOKER,
      }),
      endedByAnotherLookingOn: HoldRights.ends(hold, {
        person: BOB,
        team: ONLOOKER,
      }),
      endsWithAccessOfItsPerson: hold.endsWithAccessOf(ADA),
      endsWithAccessOfAnother: hold.endsWithAccessOf(BOB),
      turnsFromAPerson: hold.takesTurnsFrom(Voice.person(BOB)),
      turnsFromTheWorld: hold.takesTurnsFrom(Voice.world(BOB)),
      turnsFromAStation: hold.takesTurnsFrom(Voice.station()),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'states',
      LAWS.states,
      seen(observations, 'states'),
      expected.states,
    ) ??
    differs('ended', LAWS.ended, seen(observations, 'ended'), expected.ended) ??
    differs(
      'rights',
      LAWS.rights,
      seen(observations, 'rights'),
      expected.rights,
    ) ??
    pass,
  calibrations: [
    {
      name: 'the line’s own run counts as a turn',
      law: LAWS.states,
      history: { enumerated: 1 },
      corrupt: saying('states', [{ ...BEGUN, turns: [HELD_FROM] }]),
    },
    {
      name: 'an open hold has ended',
      law: LAWS.ended,
      history: { enumerated: 0 },
      corrupt: saying('ended', at(1).toISOString()),
    },
    {
      name: 'nobody may drive it',
      law: LAWS.rights,
      history: { enumerated: 0 },
      corrupt: saying('rights', rightsOf(false)),
    },
  ],
});
