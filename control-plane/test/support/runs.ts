import type { RunState } from '@runs/domain/value-objects/run-state';
import type { run } from '@runs/infrastructure/persistence/drizzle/schemas/run.schema';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { BriefedMemoriesParts } from '@work/domain/value-objects/briefed-memories.vo';
import type { BriefedTaskParts } from '@work/domain/value-objects/briefed-task.vo';
import type { StationConfigParts } from '@work/domain/value-objects/station-config.vo';
import type { dispatch } from '@work/infrastructure/persistence/drizzle/schemas/dispatch.schema';

type DispatchRow = typeof dispatch.$inferInsert;
type RunRow = typeof run.$inferInsert;

interface Configured {
  readonly workspaceId?: string;
  readonly teamId?: string | null;
  readonly fingerprint?: string | null;
  readonly config?: StationConfigParts | null;
  readonly briefedTask?: BriefedTaskParts | null;
  readonly briefing?: string | null;
  readonly briefedMemories?: BriefedMemoriesParts;
  readonly orderedAt?: Date;
  readonly endedAt?: Date | null;
  readonly outcome?: DispatchRow['outcome'];
  readonly failure?: string | null;
}

const configured = (input: Configured) => ({
  workspaceId: input.workspaceId ?? 'ws_1',
  teamId: input.teamId ?? null,
  stationFingerprint: input.fingerprint ?? null,
  stationConfig: input.config ?? null,
  briefedTask: input.briefedTask ?? null,
  briefing: input.briefing ?? null,
  briefedMemories: input.briefedMemories ?? { briefed: [], omitted: [] },
  orderedAt: input.orderedAt ?? new Date(),
  enqueued: true,
  endedAt: input.endedAt ?? null,
  outcome: input.endedAt ? (input.outcome ?? 'completed') : null,
  failure: input.failure ?? null,
});

export const aDispatch = (
  input: Configured & {
    readonly runId: string;
    readonly taskId?: string;
    readonly revision?: number;
    readonly stationId?: string;
    readonly chatId?: string;
    readonly superseded?: boolean;
    readonly repositories?: readonly string[];
  },
): DispatchRow => {
  const superseded = input.superseded ?? false;
  const ending = superseded
    ? {
        endedAt: input.endedAt ?? input.orderedAt ?? new Date(),
        outcome: 'failed' as const,
        failure: input.failure ?? 'exited',
      }
    : {};

  return {
    id: input.runId,
    ...configured({ ...input, ...ending }),
    ...(nonEmpty(input.chatId)
      ? { kind: 'chat' as const, chatId: input.chatId }
      : {
          kind: 'task' as const,
          taskId: input.taskId,
          taskRevision: input.revision ?? 0,
          stationId: input.stationId,
        }),
    detachedAt: superseded ? ending.endedAt : null,
    superseded,
    repositories: input.repositories ?? [],
  };
};

export const aTrial = (
  input: Configured & {
    readonly runId: string;
    readonly basedOn: string;
    readonly taskId: string;
    readonly stationId: string;
    readonly asOf?: Date | null;
    readonly repositories?: readonly {
      readonly path: string;
      readonly repository: string;
    }[];
  },
): DispatchRow => ({
  id: input.runId,
  ...configured(input),
  enqueued: false,
  kind: 'trial',
  basedOnRunId: input.basedOn,
  taskId: input.taskId,
  stationId: input.stationId,
  asOf: input.asOf ?? null,
  trialRepositories: [...(input.repositories ?? [])],
});

export const aTurn = (
  turn: 'pending' | 'kept' = 'kept',
  suspendedAt: Date = new Date(),
): Required<Pick<RunRow, 'turn' | 'suspendedAt' | 'turnReport'>> => ({
  turn,
  suspendedAt,
  turnReport: {
    handover: {
      next: 'review',
      note: 'Which queue?',
      suggest: '',
      attachments: [],
    },
    session: null,
    heads: [],
    reportedBy: 'runner_1',
  },
});

export const outcomeOf = (
  state: RunState,
): Pick<RunRow, 'exitCode' | 'failure'> => {
  if (state === 'completed' || state === 'suspended') {
    return { exitCode: 0, failure: null };
  }
  if (state === 'failed') {
    return { exitCode: 1, failure: 'exited' };
  }

  return state === 'cancelled'
    ? { exitCode: -1, failure: 'cancelled' }
    : { exitCode: null, failure: null };
};

type Requested = Pick<
  RunRow,
  | 'requesterOwner'
  | 'requesterKind'
  | 'requesterId'
  | 'requesterToken'
  | 'teamId'
  | 'holdsTurn'
  | 'gated'
  | 'actsBeyondItself'
  | 'asks'
  | 'listed'
  | 'exclusive'
  | 'waitsOutUsageLimits'
  | 'workingCopyKey'
  | 'workingCopyRejoinable'
  | 'workingCopyRestores'
>;

const ACTS = {
  holdsTurn: false,
  gated: false,
  actsBeyondItself: true,
  asks: 'requester' as const,
  listed: true,
  waitsOutUsageLimits: false,
};

const ISOLATED = {
  holdsTurn: false,
  gated: false,
  actsBeyondItself: false,
  asks: 'recorded' as const,
  listed: false,
  exclusive: false,
  waitsOutUsageLimits: false,
};

export const requestedByTask = (
  taskId: string,
  input: { readonly revision?: number; readonly teamId?: string | null } = {},
): Requested => ({
  requesterOwner: 'work',
  requesterKind: 'task',
  requesterId: taskId,
  requesterToken: String(input.revision ?? 0),
  teamId: input.teamId ?? null,
  ...ACTS,
  holdsTurn: true,
  gated: true,
  exclusive: true,
  waitsOutUsageLimits: true,
  workingCopyKey: `work/task-${taskId}`,
  workingCopyRejoinable: true,
  workingCopyRestores: 'always',
});

export const requestedByChat = (
  chatId: string,
  input: { readonly teamId?: string | null } = {},
): Requested => ({
  requesterOwner: 'work',
  requesterKind: 'chat',
  requesterId: chatId,
  requesterToken: null,
  teamId: input.teamId ?? null,
  ...ACTS,
  exclusive: true,
  waitsOutUsageLimits: true,
  workingCopyKey: `work/chat-${chatId}`,
  workingCopyRejoinable: true,
  workingCopyRestores: 'when-continuing',
});

export const requestedBySpec = (
  runId: string,
  key: string | null = null,
): Requested => ({
  requesterOwner: 'workspace',
  requesterKind: 'spec',
  requesterId: runId,
  requesterToken: null,
  teamId: null,
  ...ACTS,
  exclusive: false,
  workingCopyKey: nonEmpty(key) ? `workspace/${key}` : null,
  workingCopyRejoinable: nonEmpty(key) ? false : null,
  workingCopyRestores: nonEmpty(key) ? 'when-continuing' : null,
});

export const requestedByReplay = (
  runId: string,
  teamId: string | null = null,
): Requested => ({
  requesterOwner: 'replays',
  requesterKind: 'replay',
  requesterId: runId,
  requesterToken: null,
  teamId,
  ...ISOLATED,
  workingCopyKey: `replays/replay-${runId}`,
  workingCopyRejoinable: false,
  workingCopyRestores: 'when-continuing',
});

export const requestedBySearch = (
  input: {
    readonly runId: string;
    readonly searchId: string;
    readonly iteration?: number;
  },
  teamId: string | null = null,
): Requested => ({
  requesterOwner: 'replays',
  requesterKind: 'search',
  requesterId: input.searchId,
  requesterToken: String(input.iteration ?? 1),
  teamId,
  ...ISOLATED,
  workingCopyKey: `replays/search-${input.runId}`,
  workingCopyRejoinable: false,
  workingCopyRestores: 'when-continuing',
});

export const RAN_IN = `ghcr.io/acme/runner@sha256:${'e'.repeat(64)}`;
