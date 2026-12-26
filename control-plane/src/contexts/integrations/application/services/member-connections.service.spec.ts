import { MemberConnections } from '@integrations/application/services/member-connections.service';
import type { IntegrationConnectionRepository } from '@integrations/domain/repositories/integration-connection.repository';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');

const ADA = UserId.of('user_ada');

const disconnecting = () => {
  const removeOfPerson = vi.fn(async () => {});
  const warn = vi.fn();
  const connections = new MemberConnections(
    partial<IntegrationConnectionRepository>({ removeOfPerson }),
    partial<LoggerPort>({ warn }),
  );

  return { connections, removeOfPerson, warn };
};

describe('MemberConnections', () => {
  it('removes every connection of the person in the workspace', async () => {
    const { connections, removeOfPerson } = disconnecting();

    await connections.disconnect(WORKSPACE, ADA);

    expect(removeOfPerson).toHaveBeenCalledExactlyOnceWith(WORKSPACE, ADA);
  });

  it('warns and fails where they cannot be removed, so the delivery tries again', async () => {
    const { connections, removeOfPerson, warn } = disconnecting();

    removeOfPerson.mockRejectedValueOnce(new Error('refused'));

    await expect(connections.disconnect(WORKSPACE, ADA)).rejects.toThrow(
      'refused',
    );
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
