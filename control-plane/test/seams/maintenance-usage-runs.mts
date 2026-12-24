// What the oracles of the usage detectors share: runs told as blocks of the same kind, from the first to the last.
import { isDeepStrictEqual } from 'node:util';

import type { UsageSettling } from '@maintenance/domain/aggregates/pattern.aggregate';
import type { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import type { UsageRun } from '@maintenance/domain/value-objects/usage-run';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { differs, pass, type Verdict } from '@tanstack/oracles';

import { type Observe, saying, seen, sequences } from './histories';

export const MINUTE_MS = 60_000;
export const DAY_MS = 24 * 60 * MINUTE_MS;

export const NOW = new Date('2026-11-29T12:00:00.000Z');

export const STATION = {
  id: StationId.of('station_build'),
  name: 'Implementation',
};

// So many runs of a kind, one after the other.
export type Block<Kind extends string> = readonly [count: number, kind: Kind];

export const blocksOf = <Kind extends string>(
  kinds: readonly Kind[],
  counts: readonly number[],
  most: number,
): (readonly Block<Kind>[])[] =>
  sequences(
    kinds.flatMap((kind) => counts.map((count): Block<Kind> => [count, kind])),
    most,
  );

export const kindsIn = <Kind extends string>(
  blocks: readonly Block<Kind>[],
): Kind[] =>
  blocks.flatMap(([count, kind]) =>
    Array.from({ length: count }, (): Kind => kind),
  );

export const told = (blocks: readonly Block<string>[]): string =>
  blocks.map(([count, kind]) => `${count} ${kind}`).join(', ') || 'no runs';

export const identityOf = (
  index: number,
  task: string,
  beganAt: Date,
): Pick<UsageRun, 'runId' | 'taskId' | 'beganAt'> => ({
  runId: RunId.of(`run_${String(index).padStart(4, '0')}`),
  taskId: TaskId.of(task),
  beganAt,
});

export const usageRun = (
  index: number,
  task: string,
  beganAt: Date,
  change: Partial<UsageRun>,
): UsageRun => ({
  ...identityOf(index, task, beganAt),
  succeeded: true,
  cost: null,
  tokens: { input: null, output: null, cacheRead: null, cacheWrite: null },
  context: null,
  model: null,
  effort: null,
  agentFingerprint: 'config_old',
  skills: [],
  skillsRead: null,
  tools: [],
  toolsUsed: null,
  memories: { briefed: [], duringRun: [] },
  ...change,
});

// The value of a fact of a finding, or nothing where it has none.
export const factOf = (
  finding: {
    readonly facts: readonly {
      readonly label: string;
      readonly value: string;
    }[];
  },
  label: string,
): string | null =>
  finding.facts.find((each) => each.label === label)?.value ?? null;

// Whether a finding speaks of the runs after a fix, not of the last ones.
export const isAfterFix = (finding: UsageFinding): boolean =>
  / after the (?:fix|change)\b/u.test(finding.summary);

// What became of a fix: how far it is, or what the new finding says.
export const settled = (
  settling: UsageSettling,
  said: (finding: UsageFinding) => object,
): object => {
  if (settling.kind === 'waiting') {
    const { runs, waitingFor } = settling.progress;

    return { kind: settling.kind, runs, for: waitingFor };
  }

  return settling.kind === 'over'
    ? { kind: settling.kind, ...said(settling.finding) }
    : { kind: settling.kind };
};

type Observations = Parameters<typeof seen>[0];

interface SaidInAnyOrder {
  readonly check: (
    history: unknown,
    observations: Observations,
    expected: unknown,
  ) => Verdict;
  readonly calibrations: {
    readonly name: string;
    readonly law: string;
    readonly history: { readonly enumerated: number };
    readonly corrupt: ReturnType<typeof saying>;
  }[];
}

// Asks once with every list of runs as it is, and once with each from the last to the first: what each answer says, and
// whether the two are the same down to the wording and the examples.
export const observeInAnyOrder = <Answer,>(
  observe: Observe,
  answerOf: (inOrder: <Run>(runs: readonly Run[]) => readonly Run[]) => Answer,
  saidOf: (answer: Answer) => unknown,
): void => {
  const answer = answerOf((runs) => runs);
  const reversed = answerOf((runs) => [...runs].reverse());

  observe('said', saidOf(answer));
  observe('reverse', saidOf(reversed));
  observe('the same', isDeepStrictEqual(reversed, answer));
};

const THE_SAME =
  'the same finding, word for word, whatever order the runs come in';

// What the driver saw is what the model expects, also when it is given the runs from the last to the first.
export const saidInAnyOrder = (law: string): SaidInAnyOrder => {
  const reversed = `${law}, whatever order the runs come in`;

  return {
    check: (_history, observations, expected) =>
      differs('error', 'no errors', seen(observations, 'error'), null) ??
      differs('said', law, seen(observations, 'said'), expected) ??
      differs(
        'said of the reverse',
        reversed,
        seen(observations, 'reverse'),
        expected,
      ) ??
      differs('the same', THE_SAME, seen(observations, 'the same'), true) ??
      pass,
    calibrations: [
      {
        name: 'it fails',
        law: 'no errors',
        history: { enumerated: 1 },
        corrupt: saying('error', 'Error'),
      },
      {
        name: 'something else is said',
        law,
        history: { enumerated: 1 },
        corrupt: saying('said', 'something else'),
      },
      {
        name: 'the order of the runs counts',
        law: reversed,
        history: { enumerated: 1 },
        corrupt: saying('reverse', 'something else'),
      },
      {
        name: 'the order of the runs changes the finding',
        law: THE_SAME,
        history: { enumerated: 1 },
        corrupt: saying('the same', false),
      },
    ],
  };
};
