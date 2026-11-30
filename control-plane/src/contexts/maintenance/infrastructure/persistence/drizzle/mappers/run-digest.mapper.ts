import {
  RunDigest,
  type StoredRunDigest,
  type ToolFailure,
  type ToolLoop,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import type {
  runDigest,
  SetupTimeColumn,
  ToolFailureColumn,
  ToolLoopColumn,
} from '@maintenance/infrastructure/persistence/drizzle/schemas/maintenance.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

type Row = typeof runDigest.$inferSelect;

const isFields = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isText = (value: unknown): value is string => typeof value === 'string';

const isTextOrNone = (value: unknown): value is string | null =>
  value === null || isText(value);

const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const isCost = (value: unknown): value is ToolFailureColumn['costAfter'] =>
  value === null ||
  (isFields(value) && isNumber(value.amount) && isText(value.currency));

const isLoop = (value: unknown): value is ToolLoopColumn =>
  isFields(value) &&
  isText(value.tool) &&
  'command' in value &&
  isTextOrNone(value.command) &&
  'input' in value &&
  isTextOrNone(value.input) &&
  isText(value.inputKey) &&
  isNumber(value.occurrences) &&
  isNumber(value.longest) &&
  isNumber(value.calls) &&
  isText(value.at) &&
  'cost' in value &&
  isCost(value.cost);

const isFailure = (value: unknown): value is ToolFailureColumn =>
  isFields(value) &&
  isText(value.tool) &&
  'command' in value &&
  isTextOrNone(value.command) &&
  isText(value.errorKind) &&
  isText(value.errorLine) &&
  isNumber(value.calls) &&
  isText(value.at) &&
  'output' in value &&
  isTextOrNone(value.output) &&
  isNumber(value.stepsAfter) &&
  'costAfter' in value &&
  isCost(value.costAfter);

const isSetupStep = (value: unknown): boolean =>
  isFields(value) && isText(value.name) && isNumber(value.ms);

const isSetup = (value: unknown): value is SetupTimeColumn | null =>
  value === null ||
  (isFields(value) &&
    isNumber(value.setupMs) &&
    isNumber(value.wallMs) &&
    Array.isArray(value.steps) &&
    value.steps.every(isSetupStep));

export const storedRunDigestOfRow = (
  row: Pick<Row, 'runId' | 'attempt' | 'state' | 'shape' | 'version'>,
): StoredRunDigest => ({
  runId: RunId.of(row.runId),
  attempt: row.attempt,
  state: row.state,
  shape: row.shape,
  version: row.version,
});

export const runDigestOfRow = (row: Row): RunDigest => {
  const stored: unknown = row.failures;
  const loops: unknown = row.loops;

  if (!Array.isArray(stored) || !stored.every(isFailure)) {
    throw new InconsistentStateError(
      'run digest',
      `of run ${row.runId} attempt ${row.attempt} has failed tool calls in a shape it cannot read`,
    );
  }

  if (!Array.isArray(loops) || !loops.every(isLoop)) {
    throw new InconsistentStateError(
      'run digest',
      `of run ${row.runId} attempt ${row.attempt} has loops in a shape it cannot read`,
    );
  }

  const setup: unknown = row.setup;

  if (!isSetup(setup)) {
    throw new InconsistentStateError(
      'run digest',
      `of run ${row.runId} attempt ${row.attempt} has a setup time in a shape it cannot read`,
    );
  }

  return RunDigest.restored({
    runId: RunId.of(row.runId),
    attempt: row.attempt,
    workspaceId: WorkspaceId.of(row.workspaceId),
    teamId: TeamId.of(row.teamId),
    taskId: TaskId.of(row.taskId),
    recordedAt: row.recordedAt,
    state: row.state,
    shape: row.shape,
    failures: stored.map((each): ToolFailure => ({
      tool: each.tool,
      command: each.command,
      errorKind: each.errorKind,
      errorLine: each.errorLine,
      calls: each.calls,
      at: new Date(each.at),
      output: each.output,
      stepsAfter: each.stepsAfter,
      costAfter: each.costAfter && {
        amount: each.costAfter.amount,
        currency: each.costAfter.currency,
      },
    })),
    droppedKinds: row.droppedKinds,
    setup: setup && {
      setupMs: setup.setupMs,
      wallMs: setup.wallMs,
      steps: setup.steps.map((step) => ({ name: step.name, ms: step.ms })),
    },
    loops: loops.map((each): ToolLoop => ({
      tool: each.tool,
      command: each.command,
      input: each.input,
      inputKey: each.inputKey,
      occurrences: each.occurrences,
      longest: each.longest,
      calls: each.calls,
      at: new Date(each.at),
      cost: each.cost && {
        amount: each.cost.amount,
        currency: each.cost.currency,
      },
    })),
    droppedLoopKinds: row.droppedLoopKinds,
    digestedAt: row.digestedAt,
    version: row.version,
  });
};

export const rowOfRunDigest = (digest: RunDigest): Row => ({
  runId: digest.runId.value,
  attempt: digest.attempt,
  workspaceId: digest.workspaceId.value,
  teamId: digest.teamId.value,
  taskId: digest.taskId.value,
  recordedAt: digest.recordedAt,
  state: digest.state,
  shape: digest.shape,
  failures: digest.failures.map((each) => ({
    ...each,
    at: each.at.toISOString(),
  })),
  droppedKinds: digest.droppedKinds,
  setup: digest.setup,
  loops: digest.loops.map((each): ToolLoopColumn => ({
    tool: each.tool,
    command: each.command,
    input: each.input,
    inputKey: each.inputKey,
    occurrences: each.occurrences,
    longest: each.longest,
    calls: each.calls,
    at: each.at.toISOString(),
    cost: each.cost && {
      amount: each.cost.amount,
      currency: each.cost.currency,
    },
  })),
  droppedLoopKinds: digest.droppedLoopKinds,
  digestedAt: digest.digestedAt,
  version: digest.version,
});
