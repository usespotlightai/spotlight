// Which stored holds are read back, and as what.
//
//   open, with a move to Ship            // → read as it is
//   for a chat, with a run it held from  // → refused: the line did no work on it
//   ended, with a move that waits        // → refused
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import {
  holdOf,
  type HoldRow,
} from '@work/infrastructure/persistence/drizzle/mappers/hold.mapper';

import { noting, saying, seen } from './histories';

const at = (minute: number) => new Date(Date.UTC(2026, 8, 29, 12, minute));
const HEADS = {
  from: { path: 'api', commit: 'a'.repeat(40) },
  to: { path: 'api', commit: 'b'.repeat(40) },
} as const;
const COMMITS = ['none', 'from', 'to', 'both'] as const;
const MOVED = {
  why: 'The pull request was merged.',
  happening: 'github.pull_request.merged',
} as const;

const TURNS: readonly (readonly string[])[] = [
  [],
  ['run_2'],
  ['run_2', 'run_3'],
  ['run_1'],
  ['run_2', 'run_1'],
];

interface History {
  readonly chat: boolean;
  readonly from: boolean;
  readonly turns: readonly string[];
  readonly move: 'build' | 'ship' | null;
  readonly endedAt: number | null;
  readonly end: 'continue' | 'finish' | null;
  readonly exploring: boolean;
  readonly commits: (typeof COMMITS)[number];
}

const BOTH = [false, true] as const;

const HISTORIES: readonly History[] = BOTH.flatMap((chat) =>
  BOTH.flatMap((from) =>
    TURNS.flatMap((turns) =>
      ([null, 'ship', 'build'] as const).flatMap((move) =>
        [null, -1, 0, 1].flatMap((endedAt) =>
          ([null, 'continue', 'finish'] as const).flatMap((end) =>
            BOTH.flatMap((exploring) =>
              COMMITS.map((commits) => ({
                chat,
                from,
                turns,
                move,
                endedAt,
                end,
                exploring,
                commits,
              })),
            ),
          ),
        ),
      ),
    ),
  ),
);

const has = (commits: History['commits'], which: keyof typeof HEADS): boolean =>
  commits === 'both' || commits === which;

const rowOf = (history: History): HoldRow => ({
  id: 'hold_1',
  workspaceId: 'ws_1',
  taskId: 'task_1',
  heldBy: 'user_ada',
  chatId: history.chat ? 'chat_1' : null,
  stationId: 'build',
  fromRunId: history.from ? 'run_1' : null,
  turnRunIds: [...history.turns],
  startedAt: at(0),
  heldMoveTo: history.move,
  heldMoveWhy: history.move && MOVED.why,
  heldMoveHappening: history.move && MOVED.happening,
  endedAt: history.endedAt === null ? null : at(history.endedAt),
  end: history.end,
  verdict: history.exploring ? 'exploring' : 'not-right',
  fromHeads: has(history.commits, 'from') ? [HEADS.from] : [],
  toHeads: has(history.commits, 'to') ? [HEADS.to] : [],
});

const LAW = 'a hold is read as it was stored, or refused where it cannot be';

oracleProperty({
  id: 'work-hold-stored',
  law: {
    statement:
      'A stored hold is read back as it was stored, unless it says what no hold can. An open one has no end, no commits and no verdict of exploring, and holds no move to the station that it is at. An ended one has both its time and what came next, did not end before it started, and holds no move. One for an agent chat has no run that it was held from, no turns, and never counts against the line once it ends. No hold counts the run that it was held from as a turn.',
    authority:
      "hold.entity.spec.ts: 'is not stored as ended before it started' and 'is not stored with a run it held from, or with turns'; hold.mapper.spec.ts.",
    limits:
      'One checkout. Which of its problems a refused row names is not said, nor how a hold is written.',
  },
  owns: [
    'src/contexts/work/domain/entities/hold.entity.ts#problemOf',
    'src/contexts/work/domain/entities/hold.entity.ts#Hold.rehydrate',
    'src/contexts/work/infrastructure/persistence/drizzle/mappers/hold.mapper.ts#holdOf',
    'src/contexts/work/infrastructure/persistence/drizzle/mappers/hold.mapper.ts#stageOf',
  ],
  histories: HISTORIES,
  label: (history) =>
    [
      history.chat ? 'for a chat' : 'of a person',
      ...(history.from ? ['held from run_1'] : []),
      `turns ${history.turns.join(', ') || 'none'}`,
      `move to ${history.move ?? 'nowhere'}`,
      `ended at ${String(history.endedAt)} to ${history.end ?? 'nothing'}`,
      history.exploring ? 'exploring' : 'not right',
      `commits: ${history.commits}`,
    ].join('; '),
  model: (history) => {
    const { chat, from, turns, move, endedAt, end, exploring, commits } =
      history;
    const open = endedAt === null && end === null;
    const whole =
      open || (endedAt !== null && end !== null && endedAt >= 0 && !move);
    const possible = open
      ? !exploring && commits === 'none' && move !== 'build'
      : !chat || exploring;
    const ofItsDriver = chat
      ? !from && turns.length === 0
      : !(from && turns.includes('run_1'));

    return whole && possible && ofItsDriver
      ? {
          id: 'hold_1',
          by: 'user_ada',
          at: 'build',
          startedAt: at(0).toISOString(),
          chat: chat ? 'chat_1' : null,
          from: from ? 'run_1' : null,
          turns,
          move: move && { to: move, ...MOVED },
          endedAt: endedAt === null ? null : at(endedAt).toISOString(),
          end,
          verdict: exploring ? 'exploring' : 'not-right',
          fromHeads: has(commits, 'from') ? [HEADS.from] : [],
          toHeads: has(commits, 'to') ? [HEADS.to] : [],
        }
      : 'refused';
  },
  driver: noting<History>((history, observe) => {
    try {
      const hold = holdOf(rowOf(history));

      observe('read', {
        id: hold.id.value,
        by: hold.by.value,
        at: hold.stationId.value,
        startedAt: hold.startedAt.toISOString(),
        chat: hold.chat?.value ?? null,
        from: hold.from?.value ?? null,
        turns: hold.turns.map((each) => each.value),
        move: hold.heldMove && {
          to: hold.heldMove.to.value,
          why: hold.heldMove.why,
          happening: hold.heldMove.happening?.value ?? null,
        },
        endedAt: hold.endedAt?.toISOString() ?? null,
        end: hold.end,
        verdict: hold.verdict,
        fromHeads: hold.fromHeads.map(({ path, commit }) => ({ path, commit })),
        toHeads: hold.toHeads.map(({ path, commit }) => ({ path, commit })),
      });
    } catch (thrown) {
      if (!(thrown instanceof InconsistentStateError)) {
        throw thrown;
      }
      observe('read', 'refused');
    }
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('read', LAW, seen(observations, 'read'), expected) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'an open hold is refused',
      law: LAW,
      history: { enumerated: 0 },
      corrupt: saying('read', 'refused'),
    },
  ],
});
