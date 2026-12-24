// What an agent read and searched for before its first change, and which of it a later call would have shown.
//
//   search UserService; open the map, which names it  // → the search was wasted
//   search UserService; edit; open the map            // → not: the first change ends it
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

const FILE = 'repo/src/user.ts';
const SEARCHED = 'UserService';

type Target = 'the file' | 'the word';

interface Step {
  readonly call: Partial<TrailCall>;
  // What it looked up, unless it failed or another agent made it.
  readonly looks?: Target;
  // What its output names. A test only repeats what the agent found, so it shows nothing.
  readonly shows?: readonly Target[];
  // The agent already knew to look there.
  readonly asks?: readonly Target[];
  readonly changes?: true;
  readonly subagent?: true;
}

const said = (head: string): TrailCall['output'] => ({
  head,
  omittedLines: 0,
  tail: '',
  failureLines: [],
});

const search = {
  tool: 'Grep',
  kind: 'search',
  input: JSON.stringify({ pattern: SEARCHED }),
} as const;

const map = {
  tool: 'Skill',
  kind: 'other',
  input: JSON.stringify({ skill: 'map' }),
} as const;

const shell = (command: string) => ({
  tool: 'Bash',
  kind: 'execute',
  input: JSON.stringify({ command }),
});

const STEPS = {
  'read the file': {
    call: { paths: [`/workspace/${FILE}`] },
    looks: 'the file',
    asks: ['the file'],
  },
  'search the word': { call: search, looks: 'the word', asks: ['the word'] },
  'fail to search': { call: { ...search, failed: true } },
  'a subagent searches': { call: search, subagent: true },
  'read the guidance': {
    call: { paths: ['/workspace/repo/AGENTS.md'], output: said('Nothing.') },
  },
  'open the map': {
    call: { ...map, output: said(`${SEARCHED} is in ${FILE}`) },
    shows: ['the file', 'the word'],
  },
  'open the glossary': {
    call: { ...map, output: said(`userservice: who signs in`) },
    shows: ['the word'],
  },
  'fail to open the map': {
    call: { ...map, failed: true, output: said(`${SEARCHED} in ${FILE}`) },
  },
  'run the tests': {
    call: { ...shell('npm test'), output: said(`${SEARCHED} in ${FILE}`) },
  },
  edit: {
    call: { tool: 'Edit', kind: 'edit', paths: [`/workspace/${FILE}`] },
    changes: true,
  },
  'edit elsewhere': {
    call: { tool: 'Edit', kind: 'edit', paths: ['/tmp/notes.md'] },
  },
  'move in the shell': {
    call: shell('git mv a.ts b.ts'),
    changes: true,
  },
} as const satisfies Record<string, Step>;

type Name = keyof typeof STEPS;

const NAMES = [
  'read the file',
  'search the word',
  'fail to search',
  'a subagent searches',
  'read the guidance',
  'open the map',
  'open the glossary',
  'fail to open the map',
  'run the tests',
  'edit',
  'edit elsewhere',
  'move in the shell',
] as const satisfies readonly Name[];

const stepOf = (name: Name): Step => STEPS[name];

oracleProperty({
  id: 'maintenance-lookups',
  law: {
    statement:
      'The early reads are what the agent itself read and searched for before its first change in the workspace, each once with how often. One is wasted when a later call before that change shows it without asking for it: the first such call is named. Failed calls, subagents and team guidance do not count.',
    authority:
      "early-reads.spec.ts: 'counts an edit that failed as no change' and 'counts an edit, a delete or a move outside the workspace as no change'. wasted-lookups.spec.ts: 'pairs a search with the first later call whose kept output names it, with the calls and cost from the search to that call'. early-reads.ts: 'without the reads of team guidance, which agents must read first'. wasted-lookups.ts: 'a test, a build, a diff or git status names what the agent already found'. The generated test it replaces: 'never changes for anything the agent does after its first change, and never counts a read in more calls than it made'.",
    limits:
      'At most four calls; the generated test drew longer attempts. One file and one word, and searches that show nothing. The caps, costs and an output that led to the later call are in the two spec files.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/early-reads.ts#earlyReadsOf',
    'src/contexts/maintenance/domain/services/early-reads.ts#lookupsAlong',
    'src/contexts/maintenance/domain/services/early-reads.ts#toolLookupsOf',
    'src/contexts/maintenance/domain/services/early-reads.ts#changesFiles',
    'src/contexts/maintenance/domain/services/wasted-lookups.ts#wastedLookupsOf',
    'src/contexts/maintenance/domain/services/wasted-lookups.ts#pairOf',
    'src/contexts/maintenance/domain/services/wasted-lookups.ts#asksFor',
    'src/contexts/maintenance/domain/services/wasted-lookups.ts#scanned',
  ],
  histories: sequences(NAMES, 4),
  label: (names) => names.join('; ') || 'nothing',
  resolve: (names) => names,
  model: (names) => {
    const own = names
      .map((name, index) => ({ ...stepOf(name), index }))
      .filter((each) => each.subagent !== true);
    const changeAt = own.findIndex((each) => each.changes === true);
    const early = changeAt === -1 ? own : own.slice(0, changeAt);
    const targets = [
      ...new Set(early.flatMap((each) => (each.looks ? [each.looks] : []))),
    ];

    return {
      calls: early.length,
      changed: changeAt !== -1,
      reads: targets.map((target) => {
        const looked = early.filter((each) => each.looks === target);

        return { target, calls: looked.length, first: looked[0]?.index };
      }),
      wasted: targets.flatMap((target) => {
        const from = early.findIndex((each) => each.looks === target);
        const to = early.findIndex(
          (each, position) =>
            position > from &&
            each.shows?.includes(target) === true &&
            each.asks?.includes(target) !== true,
        );

        return to === -1
          ? []
          : [
              {
                target,
                from: early[from]?.index,
                to: early[to]?.index,
                calls: to - from,
              },
            ];
      }),
    };
  },
  driver: noting((names, observe) => {
    const calls = names.map((name, index): TrailCall => {
      const { call, subagent } = stepOf(name);

      return {
        step: index,
        journalStep: index,
        subagentId: subagent ? 'child_1' : null,
        server: null,
        tool: 'Read',
        kind: 'read',
        title: name,
        paths: [],
        input: null,
        inputCut: false,
        output: null,
        failed: false,
        startedAt: new Date(START + index * 1000),
        ...call,
      };
    });
    const { earlyReads: early, wastedLookups: wasted } = runDigestOf(
      {
        runId: RunId.of('run_1'),
        attempt: 1,
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TeamId.of('team_1'),
        taskId: TaskId.of('task_1'),
        recordedAt: new Date(START),
        trail: { steps: calls.length, calls, spending: [], timing: null },
      },
      { digestedAt: new Date(START), shape: DIGEST_SHAPE },
    );
    const targetOf = (target: string): string =>
      target === FILE ? 'the file' : target === SEARCHED ? 'the word' : target;

    observe('lookups', {
      calls: early?.calls,
      changed: early?.changed,
      reads: early?.reads.map((each) => ({
        target: targetOf(each.target),
        calls: each.calls,
        first: each.firstStep,
      })),
      wasted: wasted?.pairs.map((each) => ({
        target: targetOf(each.lookupTarget),
        from: each.lookupStep,
        to: each.laterStep,
        calls: each.calls,
      })),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'lookups',
      'looked up before the first change',
      seen(observations, 'lookups'),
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
      name: 'nothing is told',
      law: 'looked up before the first change',
      history: { enumerated: 0 },
      corrupt: saying('lookups', 'nothing'),
    },
  ],
});
