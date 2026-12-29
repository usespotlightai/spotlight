// The rest of what Insights keeps of a run: its usage, where it passed its task, the memories it used, the tools a
// person dismissed and when they answered an approval, in any order.
//
//   approved at 12, dismissed linear at 11  // → answered at 11, linear dismissed once
import type { RunRecord } from '@insights/domain/aggregates/run-record.aggregate';
import { RunRecord as Records } from '@insights/domain/aggregates/run-record.aggregate';
import { PersonAction } from '@insights/domain/value-objects/person-action.vo';
import {
  MemoryReference,
  type MemoryVia,
} from '@insights/domain/value-objects/run-memories.vo';
import { RunTools } from '@insights/domain/value-objects/run-tools.vo';
import { StationPass } from '@insights/domain/value-objects/station-pass.vo';
import { endOf, usageOf, WORKSPACE } from '@insights/runs.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen } from './histories';

const at = (hour: number): Date => new Date(Date.UTC(2026, 8, 30, hour));
const by = UserId.of('user_ada');
const remember =
  (via: MemoryVia, ...names: readonly string[]) =>
  (run: RunRecord): RunRecord =>
    run.recordMemories(via, names.map(MemoryReference.of));

const EVENTS = {
  ended: (run: RunRecord) => run.recordEnd(endOf()),
  'cost 2': (run: RunRecord) =>
    run.recordUsage(
      usageOf({ amount: 2 }),
      RunTools.of({ servers: [], skillsRead: ['review'] }),
    ),
  passed: (run: RunRecord) =>
    run.passTo(StationPass.of(StationId.of('station_2'), at(10))),
  'cut a and b': remember('cut', 'b', 'a'),
  'read b': remember('read', 'b'),
  'recalled b and c': remember('recalled', 'c', 'b'),
  'dismissed linear': (run: RunRecord) =>
    run.recordAction(PersonAction.of('dismissed', at(11), by), {
      tool: 'create_issue',
      server: 'linear',
    }),
  approved: (run: RunRecord) =>
    run.recordAction(PersonAction.of('approved', at(12), by), {
      tool: 'create_issue',
      server: 'linear',
    }),
} as const;

const NAMES = [
  'ended',
  'cost 2',
  'passed',
  'cut a and b',
  'read b',
  'recalled b and c',
  'dismissed linear',
  'approved',
] as const satisfies readonly (keyof typeof EVENTS)[];

oracleProperty({
  id: 'insights-run-details',
  law: {
    statement:
      'Insights keeps the same usage, station pass, memories, dismissals and approval answer of a run in whatever order it is told, each once however often. A memory the cap cut counts as read once the run looked it up. None of it decides the run. Once it ended, the run announces each change, and nothing it already knew.',
    authority:
      "run-record.aggregate.spec.ts: 'keeps the first cost it receives, before or after it ended', 'keeps the memories a run used, received before or after it ended, and says so only once it ended', 'notes each dismissal once, however often it is received', 'never lets answering an approval decide what a person did next', 'says it noted a dismissal only once it ended', and 'records that it is enriched once for each outcome it learns after it ended, and not for one it already knew'.",
    limits:
      'Not a second, different usage or pass of one run: neither happens.',
  },
  owns: [
    'src/contexts/insights/domain/aggregates/run-record.aggregate.ts#RunRecord.recordUsage',
    'src/contexts/insights/domain/aggregates/run-record.aggregate.ts#RunRecord.passTo',
    'src/contexts/insights/domain/aggregates/run-record.aggregate.ts#RunRecord.recordMemories',
    'src/contexts/insights/domain/aggregates/run-record.aggregate.ts#RunRecord.dismissed',
    'src/contexts/insights/domain/aggregates/run-record.aggregate.ts#RunRecord.recordedAction',
    'src/contexts/insights/domain/value-objects/run-memories.vo.ts#RunMemories.with',
  ],
  histories: orders(NAMES).filter((names) => names.length <= 5),
  label: (names) => names.join('; ') || 'nothing',
  resolve: (names) => names,
  model: (names) => {
    const has = (name: (typeof NAMES)[number]) => names.includes(name);
    const late = names.slice(
      has('ended') ? names.indexOf('ended') + 1 : names.length,
    );
    const memories = ['cut a and b', 'read b', 'recalled b and c'];
    const approval = has('dismissed linear') ? 11 : has('approved') ? 12 : null;
    // An approval at 12 tells nothing new once a dismissal at 11 is known.
    const nothingNew =
      late.includes('approved') &&
      has('dismissed linear') &&
      names.indexOf('dismissed linear') < names.indexOf('approved');

    return {
      cost: has('cost 2') ? 2 : null,
      skillsRead: has('cost 2') ? ['review'] : [],
      passedTo: has('passed') ? 'station_2' : null,
      cut: has('cut a and b') ? ['a', 'b'] : [],
      lookedUp: [
        ...(has('read b') || has('recalled b and c') ? ['b'] : []),
        ...(has('recalled b and c') ? ['c'] : []),
      ],
      cutThenRead:
        has('cut a and b') && (has('read b') || has('recalled b and c'))
          ? ['b']
          : [],
      dismissed: has('dismissed linear') ? ['linear create_issue'] : [],
      approvalAt: approval,
      decided: null,
      told: {
        'run-record.outcome-changed':
          late.filter((each) => !memories.includes(each)).length -
          Number(nothingNew),
        'run-record.memories-recorded': late.filter((each) =>
          memories.includes(each),
        ).length,
        'run-record.dismissal-recorded': Number(
          late.includes('dismissed linear'),
        ),
      },
    };
  },
  driver: noting((names, observe) => {
    // Each is told twice.
    const run = names
      .flatMap((name) => [name, name])
      .reduce<RunRecord>(
        (kept, name) => EVENTS[name](kept),
        Records.empty(RunId.of('run_1'), WORKSPACE),
      );
    const kinds = run.pullEvents().map((each) => each.kind);
    const count = (kind: string) =>
      kinds.filter((each) => each === kind).length;

    observe('kept', {
      cost: run.usage?.spend?.amount ?? null,
      skillsRead: run.tools?.skillsRead ?? [],
      passedTo: run.passed?.to.value ?? null,
      cut: run.memories.cut,
      lookedUp: run.memories.duringRun,
      cutThenRead: run.memories.cutThenRead,
      dismissed: run.dismissals.map((each) => `${each.server} ${each.tool}`),
      approvalAt: run.approvalAnsweredAt?.getUTCHours() ?? null,
      decided: run.actions.decidingAction?.kind ?? null,
      told: {
        'run-record.outcome-changed': count('run-record.outcome-changed'),
        'run-record.memories-recorded': count('run-record.memories-recorded'),
        'run-record.dismissal-recorded': count('run-record.dismissal-recorded'),
      },
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'kept',
      'the same in any order',
      seen(observations, 'kept'),
      expected,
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
      law: 'the same in any order',
      history: { enumerated: 1 },
      corrupt: saying('kept', 'nothing'),
    },
  ],
});
