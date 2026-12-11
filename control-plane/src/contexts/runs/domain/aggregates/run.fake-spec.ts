import type {
  Run,
  RunClaimer,
  RunOrdered,
} from '@runs/domain/aggregates/run.aggregate';
import { RunPolicy } from '@runs/domain/value-objects/run-policy.vo';
import { RunRequester } from '@runs/domain/value-objects/run-requester.vo';
import { RunnerSource } from '@runs/domain/value-objects/runner-source.vo';
import {
  RunWorkingCopy,
  WorkingCopyKey,
} from '@runs/domain/value-objects/working-copy-key.vo';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

type Ordering = Pick<RunOrdered, 'requester' | 'policy' | 'workingCopy'> & {
  readonly now: Date;
};

const ORDERED_AT = new Date('2026-01-01T00:00:00.000Z');

const TEAM = TeamId.of('team_1');

const TURN_POLICY = RunPolicy.of({
  holdsTurn: true,
  gated: true,
  actsBeyondItself: true,
  asks: 'requester',
  listed: true,
  exclusive: true,
  waitsOutUsageLimits: true,
});

const CONVERSATION_POLICY = RunPolicy.of({
  holdsTurn: false,
  gated: false,
  actsBeyondItself: true,
  asks: 'requester',
  listed: true,
  exclusive: true,
  waitsOutUsageLimits: false,
});

const ISOLATED_POLICY = RunPolicy.of({
  holdsTurn: false,
  gated: false,
  actsBeyondItself: false,
  asks: 'recorded',
  listed: false,
  exclusive: false,
  waitsOutUsageLimits: false,
});

const SPEC_POLICY = RunPolicy.of({
  holdsTurn: false,
  gated: false,
  actsBeyondItself: true,
  asks: 'requester',
  listed: true,
  exclusive: false,
  waitsOutUsageLimits: false,
});

export const orderedFor = {
  holdingTurn(
    id = 'subject_1',
    revision = 0,
    team: TeamId = TEAM,
    owner = 'requester',
    kind = 'subject',
  ): Ordering {
    return {
      requester: RunRequester.of({
        owner,
        kind,
        id,
        token: String(revision),
        team,
      }),
      policy: TURN_POLICY,
      now: ORDERED_AT,
      workingCopy: RunWorkingCopy.of({
        key: WorkingCopyKey.of(owner, `${kind}-${id}`),
        rejoinable: true,
        restores: 'always',
      }),
    };
  },

  conversing(
    id = 'conversation_1',
    team: TeamId = TEAM,
    owner = 'requester',
    kind = 'conversation',
  ): Ordering {
    return {
      requester: RunRequester.of({ owner, kind, id, team }),
      policy: CONVERSATION_POLICY,
      now: ORDERED_AT,
      workingCopy: RunWorkingCopy.of({
        key: WorkingCopyKey.of(owner, `${kind}-${id}`),
        rejoinable: true,
        restores: 'when-continuing',
      }),
    };
  },

  spec(runId = 'run_1', key: string | null = null): Ordering {
    return {
      requester: RunRequester.of({
        owner: 'workspace',
        kind: 'spec',
        id: runId,
        team: null,
      }),
      policy: SPEC_POLICY,
      now: ORDERED_AT,
      workingCopy: nonEmpty(key)
        ? RunWorkingCopy.of({
            key: WorkingCopyKey.of('workspace', key),
            rejoinable: false,
            restores: 'when-continuing',
          })
        : null,
    };
  },

  isolated(
    id = 'run_1',
    team: TeamId = TEAM,
    owner = 'isolated',
    kind = 'trial',
  ): Ordering {
    return {
      requester: RunRequester.of({ owner, kind, id, team }),
      policy: ISOLATED_POLICY,
      now: ORDERED_AT,
      workingCopy: RunWorkingCopy.of({
        key: WorkingCopyKey.of(owner, `${kind}-${id}`),
        rejoinable: false,
        restores: 'when-continuing',
      }),
    };
  },
};

export const OWN_POOL = RunnerSource.of({
  kind: 'pool',
  key: 'burst',
  platform: false,
});

export const claimer = (
  runner: RunnerId,
  workspace = 'ws_1',
  source: RunnerSource | null = OWN_POOL,
): RunClaimer => ({
  runner,
  workspaceId: WorkspaceId.of(workspace),
  source,
});

export const leaseEndOf = (run: Run): Date => {
  if (run.leaseExpiresAt === null) {
    throw new Error('expected a leased run');
  }

  return run.leaseExpiresAt;
};

export const workingCopyKeyOf = (run: Run): WorkingCopyKey => {
  if (run.workingCopyKey === null) {
    throw new Error('expected a run with a working copy');
  }

  return run.workingCopyKey;
};
