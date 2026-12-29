// A digest of a run whose trail holds odd values: every attempt can be digested, saved and read back.
//
//   a failed call with no name, no time and an empty output  // → counted, as an unnamed tool
import { RunDigest } from '@maintenance/domain/aggregates/run-digest.aggregate';
import { runDigestOf } from '@maintenance/domain/services/run-digests';
import { DIGEST_SHAPE } from '@maintenance/domain/value-objects/digest-shape';
import type {
  TrailAttempt,
  TrailCall,
} from '@maintenance/domain/value-objects/run-trail';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const NOW = new Date('2026-11-30T12:00:00.000Z');
const NEVER = new Date(Number.NaN);
const at = (seconds: number): Date => new Date(NOW.getTime() + seconds * 1000);
const LONG = 'é\u0000x'.repeat(900);

const said = (head: string, tail = '', omittedLines = 0) => ({
  head,
  tail,
  omittedLines,
  failureLines: [],
});

// Each odd call, repeated often enough to be a loop too.
const CALLS: Readonly<Record<string, Partial<TrailCall>>> = {
  plain: {},
  'no name': { tool: ' ', server: ' ', title: '' },
  'long name': { tool: LONG, server: LONG },
  'no time': { startedAt: NEVER },
  'an odd step': { step: -5, journalStep: 3_000_000 },
  'no output': { output: null },
  'a blank output': { output: said(' \n ') },
  'a long output': { output: said(LONG, LONG, 500) },
  'one long line': { output: said(`Error: ${'y'.repeat(900)}`) },
  'an odd input': { input: '{"command":' },
  'an odd command': { input: JSON.stringify({ command: `cat '${LONG}` }) },
  'a command that is none': { input: '{"command":7}' },
  'no input': { input: null },
  'a cut input': { inputCut: true },
  'an odd kind': { kind: LONG, paths: ['', LONG] },
  'an odd path': { kind: 'read', paths: [' ', '/', '/workspace/'] },
  'a subagent': { subagentId: '' },
};

const NAMES = Object.keys(CALLS);

const spending = (amount: number, currency = 'USD', when = at(1)) => ({
  at: when,
  session: '',
  subagentId: null,
  cost: { amount, currency },
});

const timing = (readyAt: Date | null, ms: number, name = 'setup') => ({
  startedAt: at(0),
  readyAt,
  agentEndedAt: at(300),
  setupSteps: [
    { name, ms },
    { name: ' ', ms: 10 },
  ],
});

const AROUND: Readonly<Record<string, Omit<TrailAttempt, 'calls'>>> = {
  nothing: { steps: 9, spending: [], timing: null },
  'odd steps': { steps: Number.NaN, spending: [], timing: null },
  'an odd cost': {
    steps: 1.5,
    spending: [spending(Number.NaN), spending(-1)],
    timing: timing(NEVER, 10),
  },
  'a cost without end': {
    steps: -5,
    spending: [spending(Number.POSITIVE_INFINITY)],
    timing: timing(at(-9), 10),
  },
  'two currencies, one blank': {
    steps: 200,
    spending: [spending(1, ''), spending(2, 'EUR', NEVER), spending(3)],
    timing: timing(null, 10),
  },
  'an odd setup': {
    steps: 200,
    spending: [spending(Number.MAX_VALUE)],
    timing: timing(at(9), Number.NaN, LONG),
  },
};

const AROUND_NAMES = Object.keys(AROUND);

oracleProperty({
  id: 'maintenance-odd-trails',
  law: {
    statement:
      'Whatever a trail holds, its attempt is digested the same way every time, the digest can be read back as it was saved, and each failed call is counted once.',
    authority:
      "run-digests.spec.ts: 'names a call with no tool name the unnamed tool, and keeps it'. That every trail can be digested, and the digest read back as it was, is the code's own rule. The generated tests it replaces: 'digests any attempt without throwing, within the caps, the same way every time' and 'restores any digest of drawn repeated calls as it was'.",
    limits:
      'At most two odd calls at once, and fewer kinds of failure than the digest keeps. What each value turns into is in run-digests.spec.ts.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/run-digests.ts#runDigestOf',
    'src/contexts/maintenance/domain/services/run-digests.ts#failuresOf',
    'src/contexts/maintenance/domain/services/run-digests.ts#outputOf',
    'src/contexts/maintenance/domain/services/run-digests.ts#setupOf',
    'src/contexts/maintenance/domain/services/run-digests.ts#setupStepsOf',
    'src/contexts/maintenance/domain/services/trail-calls.ts#costBetween',
  ],
  // Every two odd calls, and each of them with everything odd around it.
  histories: sequences(NAMES, 2).flatMap((names) =>
    AROUND_NAMES.filter(
      (around) => names.length < 2 || around === 'nothing',
    ).map((around) => ({ names, around })),
  ),
  label: ({ names, around }) =>
    `${names.join(' and ') || 'no call'}, with ${around}`,
  resolve: (history) => history,
  model: ({ names }) => ({ failed: names.length * 3, dropped: 0 }),
  driver: noting(({ names, around }, observe) => {
    const calls = names.flatMap((name, index) =>
      Array.from({ length: 3 }, (_, repeat): TrailCall => ({
        step: index,
        journalStep: index * 3 + repeat,
        subagentId: null,
        server: null,
        tool: 'Bash',
        kind: 'execute',
        title: 'Bash',
        paths: [],
        input: JSON.stringify({ command: 'npm test' }),
        inputCut: false,
        output: said('Error: boom'),
        failed: true,
        startedAt: at(index * 3 + repeat),
        ...CALLS[name],
      })),
    );
    const digest = () =>
      runDigestOf(
        {
          runId: RunId.of('run_1'),
          attempt: 1,
          workspaceId: WorkspaceId.of('ws_1'),
          teamId: TeamId.of('team_1'),
          taskId: TaskId.of('task_1'),
          recordedAt: NOW,
          trail: { ...AROUND[around], calls },
        },
        { digestedAt: NOW, shape: DIGEST_SHAPE },
      );
    const first = digest();
    const text = JSON.stringify(first);

    observe('the same', [
      JSON.stringify(digest()) === text,
      JSON.stringify(RunDigest.restored(first)) === text,
    ]);
    observe('counted', {
      failed: first.failures.reduce((sum, each) => sum + each.calls, 0),
      dropped: first.droppedKinds,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'the same',
      'digested and read back the same',
      seen(observations, 'the same'),
      [true, true],
    ) ??
    differs(
      'counted',
      'each failed call once',
      seen(observations, 'counted'),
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
      name: 'it is read back as another',
      law: 'digested and read back the same',
      history: { enumerated: 0 },
      corrupt: saying('the same', [true, false]),
    },
    {
      name: 'a call is lost',
      law: 'each failed call once',
      history: { enumerated: 0 },
      corrupt: saying('counted', { failed: -1, dropped: 0 }),
    },
  ],
});
