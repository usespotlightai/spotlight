import { UnlockTerraformStateHandler } from '@configuration/application/commands/handlers/unlock-terraform-state.handler';
import { UnlockTerraformStateCommand } from '@configuration/application/commands/unlock-terraform-state.command';
import { TerraformLockBody } from '@configuration/application/mappers/terraform-lock-body.mapper';
import { TerraformState } from '@configuration/domain/aggregates/terraform-state.aggregate';
import { TerraformStateVersionConflictError } from '@configuration/domain/exceptions/terraform-state-version-conflict.error';
import type { TerraformStateRepository } from '@configuration/domain/repositories/terraform-state.repository';
import { PrincipalRef } from '@configuration/domain/value-objects/principal-ref.vo';
import { StateName } from '@configuration/domain/value-objects/state-name.vo';
import { TerraformStateId } from '@configuration/domain/value-objects/terraform-state-id.vo';
import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { Actor } from '@shared-kernel/domain/value-objects/actor.vo';
import { Client } from '@shared-kernel/domain/value-objects/client.vo';
import { PersonPrincipal } from '@shared-kernel/domain/value-objects/principal.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');
const PERSON = PersonPrincipal.of(UserId.of('u1'));
const LOCK = { ID: 'apply-1' };

const locked = (version: number, id = LOCK.ID) =>
  TerraformState.rehydrate({
    id: TerraformStateId.of('state_1'),
    workspaceId: WORKSPACE,
    name: StateName.of('default'),
    lock: TerraformLockBody.lockOf(
      { ID: id },
      PrincipalRef.of(PERSON),
      new Date('2026-12-01T10:00:00Z'),
    ),
    versions: [],
    version,
  });

const unlocking = (
  save: (state: TerraformState) => Promise<void>,
  read: (version: number) => TerraformState = locked,
) => {
  let reads = 0;
  const states = partial<TerraformStateRepository>({
    named: async () => read(++reads),
    save: vi.fn(save),
  });
  const handler = new UnlockTerraformStateHandler(
    partial<WorkspaceAccessPort>({
      permissionsInSlug: async () => ({
        workspaceId: WORKSPACE,
        slug: 'acme',
        plans: true,
        configures: true,
        scopes: new Set(),
        isAdmin: false,
      }),
    }),
    states,
  );

  return { handler, states };
};

const unlock = (forced: boolean) =>
  new UnlockTerraformStateCommand(
    'acme',
    'default',
    Actor.of(PERSON, Client.named(undefined)),
    forced,
    forced ? undefined : LOCK,
  );

const command = unlock(false);

describe('UnlockTerraformStateHandler', () => {
  it('ends the lock also when a write of the same run was saved meanwhile', async () => {
    const { handler, states } = unlocking(async (state) => {
      if (state.version === 1) {
        throw new TerraformStateVersionConflictError('default');
      }
    });

    expect(await handler.execute(command)).toEqual({ outcome: 'done' });
    expect(states.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ version: 2, lock: null }),
    );
  });

  it('forces free the lock it met, and never the one of a run that locked meanwhile', async () => {
    const conflictsFirst = async (state: TerraformState) => {
      if (state.version === 1) {
        throw new TerraformStateVersionConflictError('default');
      }
    };
    const same = unlocking(conflictsFirst);
    const other = unlocking(conflictsFirst, (version) =>
      locked(version, version === 1 ? 'stuck' : 'new-run'),
    );

    expect(await same.handler.execute(unlock(true))).toEqual({
      outcome: 'done',
    });
    await expect(other.handler.execute(unlock(true))).rejects.toThrow(
      'changed while this request ran',
    );
    expect(other.states.save).toHaveBeenCalledTimes(1);
  });

  it('gives up when the state keeps changing', async () => {
    const { handler, states } = unlocking(async () => {
      throw new TerraformStateVersionConflictError('default');
    });

    await expect(handler.execute(command)).rejects.toThrow(
      'changed while this request ran',
    );
    expect(states.save).toHaveBeenCalledTimes(5);
  });
});
