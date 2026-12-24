// Which calls an agent repeated three times or more in a row.
//
//   test; test; test; diff; test; test; test  // → one loop, twice
//   test; test; cut; test                     // → none: nobody knows what the cut call asked
import { RunDigest } from '@maintenance/domain/aggregates/run-digest.aggregate';
import { runDigestOf } from '@maintenance/domain/services/run-digests';
import { DIGEST_SHAPE } from '@maintenance/domain/value-objects/digest-shape';
import type { TrailCall } from '@maintenance/domain/value-objects/run-trail';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const START = Date.UTC(2026, 10, 30, 12);

const at = (minutes: number): Date => new Date(START + minutes * 60_000);

// What each call asks, by which agent. The same words of another tool are another call.
const CALLS = {
  test: { agent: null, tool: 'Bash', asks: 'npm test', cut: false },
  'test, spaced': { agent: null, tool: 'Bash', asks: 'npm test', cut: false },
  diff: { agent: null, tool: 'Bash', asks: 'git diff', cut: false },
  'test, other tool': {
    agent: null,
    tool: 'Run',
    asks: 'npm test',
    cut: false,
  },
  'test, cut': { agent: null, tool: 'Bash', asks: 'npm test', cut: true },
  'test, by a subagent': {
    agent: 'child_1',
    tool: 'Bash',
    asks: 'npm test',
    cut: false,
  },
} as const satisfies Record<
  string,
  {
    readonly agent: string | null;
    readonly tool: string;
    readonly asks: string;
    readonly cut: boolean;
  }
>;

type Name = keyof typeof CALLS;

const NAMES = [
  'test',
  'test, spaced',
  'diff',
  'test, other tool',
  'test, cut',
  'test, by a subagent',
] as const satisfies readonly Name[];

const callOf = (name: Name, index: number): TrailCall => {
  const { agent, tool, asks, cut } = CALLS[name];

  return {
    step: index,
    journalStep: index,
    subagentId: agent,
    server: null,
    tool,
    kind: 'execute',
    title: tool,
    paths: [],
    input: JSON.stringify({
      command: name === 'test, spaced' ? ` ${asks.replace(' ', '   ')} ` : asks,
    }),
    inputCut: cut,
    output: null,
    // A repeated call counts whether it fails or not.
    failed: index % 2 === 0,
    startedAt: at(index),
  };
};

interface Loop {
  readonly tool: string;
  readonly asks: string;
  readonly at: number;
  readonly occurrences: number;
  readonly longest: number;
  readonly calls: number;
}

const BLOCKS = [
  ['test', 'test', 'test'],
  ['test', 'test, spaced', 'test', 'test'],
  ['test', 'test, by a subagent', 'test', 'test, by a subagent', 'test'],
  ['diff', 'diff', 'diff'],
  ['diff'],
  ['test'],
  ['test, cut', 'test, cut', 'test, cut'],
] as const satisfies readonly (readonly Name[])[];

oracleProperty({
  id: 'maintenance-repeated-calls',
  law: {
    statement:
      'A loop is three or more calls in a row by one agent, of one tool and with one input. Loops of the same call are one kind: how often it came, its longest, and all its calls. A call whose input was cut is in none. The loops are listed by when the first of each began.',
    authority:
      "run-digests.spec.ts: 'joins calls whose inputs differ only in spaces, a shell description or a timestamp', 'never joins a call whose input the trail cut at its limit' and 'keeps the first kinds of loop up to the cap, counts every later loop of a kept kind'. The generated test it replaces: 'finds every run of 3 or more equal calls in a row in any sequence of calls'.",
    limits:
      'Which inputs are one is maintenance-input-keys. Loops past the cap and what a loop cost are in run-digests.spec.ts.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/run-digests.ts#foundLoopsOf',
    'src/contexts/maintenance/domain/services/run-digests.ts#repeats',
    'src/contexts/maintenance/domain/services/run-digests.ts#callsByAgentOf',
    'src/contexts/maintenance/domain/services/run-digests.ts#loopsOf',
    'src/contexts/maintenance/domain/services/run-digests.ts#toolLoopOf',
  ],
  histories: [
    ...sequences(NAMES, 5),
    ...sequences(BLOCKS, 4)
      .filter((blocks) => blocks.length > 2)
      .map((blocks) => blocks.flat()),
  ],
  label: (names) => names.join('; ') || 'nothing',
  resolve: (names) => names,
  model: (names) => {
    const found: Loop[] = [];

    for (const agent of [null, 'child_1']) {
      const made = names
        .map((name, index) => ({ ...CALLS[name], index }))
        .filter((each) => each.agent === agent);

      for (const [position, first] of made.entries()) {
        const same = (other: (typeof made)[number] | undefined): boolean =>
          other !== undefined &&
          !other.cut &&
          other.tool === first.tool &&
          other.asks === first.asks;

        if (first.cut || same(made[position - 1])) {
          continue;
        }

        const rest = made.slice(position);
        const end = rest.findIndex((each) => !same(each));
        const length = end === -1 ? rest.length : end;

        if (length >= 3) {
          found.push({
            tool: first.tool,
            asks: first.asks,
            at: first.index,
            occurrences: 1,
            longest: length,
            calls: length,
          });
        }
      }
    }

    const kinds: Loop[] = [];

    for (const loop of found.sort((a, b) => a.at - b.at)) {
      const known = kinds.findIndex(
        (each) => each.tool === loop.tool && each.asks === loop.asks,
      );

      if (known === -1) {
        kinds.push(loop);
      } else {
        const kind = kinds[known];

        kinds[known] = {
          ...kind,
          occurrences: kind.occurrences + 1,
          longest: Math.max(kind.longest, loop.longest),
          calls: kind.calls + loop.calls,
        };
      }
    }

    return kinds;
  },
  driver: noting((names, observe) => {
    const digest = runDigestOf(
      {
        runId: RunId.of('run_1'),
        attempt: 1,
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TeamId.of('team_1'),
        taskId: TaskId.of('task_1'),
        recordedAt: at(0),
        trail: {
          steps: names.length,
          calls: names.map(callOf),
          spending: [],
          timing: null,
        },
      },
      { digestedAt: at(100), shape: DIGEST_SHAPE },
    );

    observe(
      'loops',
      digest.loops.map((each) => ({
        tool: each.tool,
        asks: each.command,
        at: (each.at.getTime() - START) / 60_000,
        occurrences: each.occurrences,
        longest: each.longest,
        calls: each.calls,
      })),
    );
    observe(
      'kept as it was',
      JSON.stringify(RunDigest.restored(digest)) === JSON.stringify(digest),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'loops',
      'three or more of one call in a row',
      seen(observations, 'loops'),
      expected,
    ) ??
    differs(
      'kept as it was',
      'read back as it was saved',
      seen(observations, 'kept as it was'),
      true,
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
      law: 'three or more of one call in a row',
      history: { enumerated: 1 },
      corrupt: saying('loops', 'nothing'),
    },
    {
      name: 'it is read back as another',
      law: 'read back as it was saved',
      history: { enumerated: 1 },
      corrupt: saying('kept as it was', false),
    },
  ],
});
