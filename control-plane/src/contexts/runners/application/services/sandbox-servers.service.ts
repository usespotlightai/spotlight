import type {
  ListeningPortView,
  SandboxServersPort,
} from '@runners/application/ports/sandbox-servers.port';
import type { SandboxesPort } from '@runners/application/ports/sandboxes.port';
import { SandboxPorts } from '@runners/domain/aggregates/sandbox-ports.aggregate';
import { SandboxPortsVersionConflictError } from '@runners/domain/exceptions/sandbox-ports-version-conflict.error';
import type { SandboxPortsRepository } from '@runners/domain/repositories/sandbox-ports.repository';
import type { SandboxRepository } from '@runners/domain/repositories/sandbox.repository';
import { ListeningPort } from '@runners/domain/value-objects/listening-port.vo';
import { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const ATTEMPTS = 3;

export interface ReportedPort {
  readonly port: number;
  readonly address: string;
  readonly process: string;
  readonly command: readonly string[];
  readonly cwd: string;
}

const viewOf = (port: ListeningPort): ListeningPortView => ({
  port: port.port,
  address: port.address,
  process: port.process,
  command: port.command,
  cwd: port.cwd,
});

const retried = async (work: () => Promise<void>): Promise<void> => {
  for (let attempt = 1; ; attempt++) {
    try {
      await work();
      return;
    } catch (error) {
      if (
        !(error instanceof SandboxPortsVersionConflictError) ||
        attempt >= ATTEMPTS
      ) {
        throw error;
      }
    }
  }
};

export const portsOfOpenSandbox = async (
  sandboxes: SandboxRepository,
  reports: SandboxPortsRepository,
  workspaceId: string,
  key: string,
): Promise<SandboxPorts | null> => {
  const open = await sandboxes.openFor(
    WorkspaceId.of(workspaceId),
    SandboxKey.of(key),
  );

  return open ? reports.find(open.id) : null;
};

export class SandboxServers implements SandboxServersPort {
  constructor(
    private readonly authenticated: SandboxesPort,
    private readonly sandboxes: SandboxRepository,
    private readonly reports: SandboxPortsRepository,
  ) {}

  async report(
    sandboxId: string,
    token: string | undefined,
    reported: readonly ReportedPort[],
  ): Promise<boolean> {
    const sandbox = await this.authenticated.authenticate(token);

    if (!sandbox || sandbox.id !== sandboxId) {
      return false;
    }

    const ports = reported.map((each) => ListeningPort.of(each));

    if (!sandbox.open) {
      return true;
    }

    const id = SandboxId.of(sandbox.id);

    await retried(async () => {
      const found = await this.reports.find(id);

      if (!found) {
        await this.reports.add(
          SandboxPorts.firstReport({
            sandboxId: id,
            workspaceId: WorkspaceId.of(sandbox.workspaceId),
            ports,
          }),
        );
      } else if (found.changesWith(ports)) {
        found.report(ports);
        await this.reports.save(found);
      }
    });

    if (!(await this.sandboxes.find(id))?.isOpen) {
      await this.forget(id);
    }

    return true;
  }

  async forget(sandboxId: SandboxId): Promise<void> {
    await retried(async () => {
      const found = await this.reports.find(sandboxId);

      if (found) {
        await this.reports.remove(found);
      }
    });
  }

  async listeningIn(
    workspaceId: string,
    key: string,
  ): Promise<readonly ListeningPortView[]> {
    const found = await portsOfOpenSandbox(
      this.sandboxes,
      this.reports,
      workspaceId,
      key,
    );

    return found ? found.ports.map(viewOf) : [];
  }
}
