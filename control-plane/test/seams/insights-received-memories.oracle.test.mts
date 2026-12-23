// Which memories Insights keeps of a run, from what it is told while and after it runs.
//
//   a person drives it, the cap cut a  // → nothing: cuts are kept of a line's runs only
import { deletionsInMemory } from '@insights/application/ports/deletions.fake-spec';
import type { EndedRun, WorkPort } from '@insights/application/ports/work.port';
import { FactRecorder } from '@insights/application/services/fact-recorder.service';
import { RecordRunMemories } from '@insights/application/services/record-run-memories.service';
import { DeletionScope } from '@insights/domain/value-objects/deletion-scope.vo';
import {
  endOf,
  inTransaction,
  RunRecordsInMemory,
  SET_UP,
  TEAM,
  WORKSPACE,
} from '@insights/runs.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const STEPS = [
  'briefed with a',
  'recalled a',
  'of no task',
  'a way it does not know',
  'cut b of a line',
  'cut c of a person',
  'cut nothing of a line',
  'task deleted',
  'team deleted',
] as const;

const RUN = {
  runId: 'run_1',
  workspaceId: WORKSPACE.value,
  taskId: 'task_1',
};

const END = endOf();
const RAN: EndedRun = {
  runId: RunId.of(RUN.runId),
  workspaceId: WORKSPACE,
  teamId: TEAM,
  lineId: END.location.lineId,
  stationId: END.location.stationId,
  taskId: TaskId.of(RUN.taskId),
  fingerprint: null,
  agentFingerprint: null,
  runNumber: 1,
  ...SET_UP,
  endedAt: END.endedAt,
};

oracleProperty({
  id: 'insights-received-memories',
  law: {
    statement:
      'Insights keeps the memories a run was briefed with, recalled or had cut by the cap, in any order and once each. A cut is kept only of a line’s run. It keeps nothing of a run of no task, of a way it does not know, or of a deleted task or team, before or after.',
    authority:
      "record-run-memories.service.spec.ts: 'changes nothing when it receives the same memories again, or none', 'keeps nothing for a task that was deleted, and lets go of what it stored', and 'keeps the memories the cap cut from a line’s run, but none from a run a person drives'.",
    limits: 'One run. insights-run-details covers what each way counts as.',
  },
  owns: [
    'src/contexts/insights/application/services/record-run-memories.service.ts#RecordRunMemories.used',
    'src/contexts/insights/application/services/record-run-memories.service.ts#RecordRunMemories.briefed',
  ],
  histories: sequences(STEPS, 4),
  label: (steps) => steps.join('; ') || 'nothing',
  resolve: (steps) => steps,
  model: (steps) => {
    const has = (step: (typeof STEPS)[number]) => steps.includes(step);
    const kept = {
      briefed: has('briefed with a') ? ['a'] : [],
      recalled: has('recalled a') ? ['a'] : [],
      cut: has('cut b of a line') ? ['b'] : [],
    };

    // What arrives after the deletion drops what was kept before it.
    const last = Math.max(
      ...(['briefed with a', 'recalled a', 'cut b of a line'] as const).map(
        (each) => steps.lastIndexOf(each),
      ),
    );
    const none =
      last < 0 ||
      (['task deleted', 'team deleted'] as const).some(
        (each) => has(each) && last > steps.indexOf(each),
      );

    return none ? null : kept;
  },
  driver: noting(async (steps, observe) => {
    const records = new RunRecordsInMemory();
    const deletions = deletionsInMemory();
    const recording = new RecordRunMemories(
      // Only Work knows the team of a run Insights has not heard the end of.
      partial<WorkPort>({
        endedRun: async (runId) => (runId.value === RUN.runId ? RAN : null),
      }),
      records,
      new FactRecorder(deletions),
      inTransaction,
    );
    const used = (via: string, taskId: string | null = RUN.taskId) =>
      recording.used({ ...RUN, taskId, via, memories: ['a'] });
    const cut = (driver: 'line' | 'person', ...omitted: readonly string[]) =>
      recording.briefed({ ...RUN, driver, omitted });
    const DO: Record<(typeof STEPS)[number], () => Promise<void>> = {
      'briefed with a': () => used('briefed'),
      'recalled a': () => used('recalled'),
      'of no task': () => used('read', null),
      'a way it does not know': () => used('dreamt'),
      'cut b of a line': () => cut('line', 'b'),
      'cut c of a person': () => cut('person', 'c'),
      'cut nothing of a line': () => cut('line'),
      'team deleted': () =>
        deletions.markDeleted(DeletionScope.ofTeam(WORKSPACE, TEAM)),
      'task deleted': () =>
        deletions.markDeleted(
          DeletionScope.ofTask(WORKSPACE, TaskId.of(RUN.taskId)),
        ),
    };

    for (const step of steps) {
      await DO[step]();
    }

    const kept = (await records.of(RunId.of(RUN.runId)))?.memories;

    observe(
      'memories',
      kept
        ? { briefed: kept.briefed, recalled: kept.recalled, cut: kept.cut }
        : null,
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'memories',
      'once each, of a task that is there',
      seen(observations, 'memories'),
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
      law: 'once each, of a task that is there',
      history: { enumerated: 1 },
      corrupt: saying('memories', 'nothing'),
    },
  ],
});
