import type { KeptServerDto } from '@runners/application/dto/kept-server.dto';
import type { AttachedSandboxesPort } from '@runners/application/ports/attached-sandboxes.port';
import type {
  SandboxServersPort,
  SandboxServerView,
  ServerStart,
} from '@runners/application/ports/sandbox-servers.port';
import type { SandboxTunnelsPort } from '@runners/application/ports/sandbox-tunnels.port';
import type { SandboxesPort } from '@runners/application/ports/sandboxes.port';
import { KeptServers } from '@runners/domain/aggregates/kept-servers.aggregate';
import { SandboxPorts } from '@runners/domain/aggregates/sandbox-ports.aggregate';
import { KeptServersVersionConflictError } from '@runners/domain/exceptions/kept-servers-version-conflict.error';
import { NoKeptServerOnPortError } from '@runners/domain/exceptions/no-kept-server-on-port.error';
import { SandboxHasNoKeyError } from '@runners/domain/exceptions/sandbox-has-no-key.error';
import { SandboxNotRunningError } from '@runners/domain/exceptions/sandbox-not-running.error';
import { SandboxPortsVersionConflictError } from '@runners/domain/exceptions/sandbox-ports-version-conflict.error';
import { ServerDidNotStartError } from '@runners/domain/exceptions/server-did-not-start.error';
import type { KeptServersRepository } from '@runners/domain/repositories/kept-servers.repository';
import type { SandboxPortsRepository } from '@runners/domain/repositories/sandbox-ports.repository';
import type { SandboxRepository } from '@runners/domain/repositories/sandbox.repository';
import { KeptServer } from '@runners/domain/value-objects/kept-server.vo';
import { ListeningPort } from '@runners/domain/value-objects/listening-port.vo';
import { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const ATTEMPTS = 3;

export interface ReportedPort {
  readonly port: number;
  readonly address: string;
  readonly process: string;
  readonly command: readonly string[];
  readonly cwd: string;
  readonly title: string | null;
}

export interface ReportedServer extends ReportedPort {
  readonly label: string | null;
}

const viewOf = (
  port: ListeningPort,
  label: string | null,
  state: SandboxServerView['state'],
): SandboxServerView => ({
  port: port.port,
  address: port.address,
  process: port.process,
  command: port.command,
  cwd: port.cwd,
  title: port.title,
  label,
  state,
});

const retried = async <T>(work: () => Promise<T>): Promise<T> => {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      if (
        !(
          error instanceof SandboxPortsVersionConflictError ||
          error instanceof KeptServersVersionConflictError
        ) ||
        attempt >= ATTEMPTS
      ) {
        throw error;
      }
    }
  }
};

export class SandboxServers implements SandboxServersPort {
  constructor(
    private readonly authenticated: SandboxesPort,
    private readonly sandboxes: SandboxRepository,
    private readonly reports: SandboxPortsRepository,
    private readonly kept: KeptServersRepository,
    private readonly attached: AttachedSandboxesPort,
    private readonly tunnels: SandboxTunnelsPort,
    private readonly clock: ClockPort,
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

  async keep(
    sandboxId: string,
    token: string | undefined,
    reported: readonly ReportedServer[],
  ): Promise<boolean> {
    const sandbox = await this.authenticated.authenticate(token);

    if (!sandbox || sandbox.id !== sandboxId) {
      return false;
    }

    const servers = reported.map((each) =>
      KeptServer.of({ ...each, sandboxId: sandbox.id }),
    );

    if (!nonEmpty(sandbox.key)) {
      throw new SandboxHasNoKeyError(sandbox.id);
    }

    const id = SandboxId.of(sandbox.id);
    const workspaceId = WorkspaceId.of(sandbox.workspaceId);
    const key = SandboxKey.of(sandbox.key);

    const written = await retried(async () => {
      const found = await this.kept.find(workspaceId, key);

      // Checked after the list is read: a new sandbox of the key that writes the list later makes this write conflict.
      if (!(await this.sandboxes.find(id))?.keepsServers) {
        return false;
      }

      if (!found) {
        await this.kept.add(KeptServers.first({ workspaceId, key, servers }));
        return true;
      }

      if (!found.keep(id, servers)) {
        return false;
      }

      await this.kept.save(found);
      return true;
    });

    if (written && !(await this.sandboxes.find(id))?.keepsServers) {
      await this.removeKept(workspaceId, key, (each) => each.isKeptIn(id));
    }

    return true;
  }

  async keptFor(
    sandboxId: string,
    token: string | undefined,
  ): Promise<readonly KeptServerDto[] | null> {
    const sandbox = await this.authenticated.authenticate(token);

    if (!sandbox || sandbox.id !== sandboxId) {
      return null;
    }

    if (!nonEmpty(sandbox.key)) {
      return [];
    }

    const kept = await this.kept.find(
      WorkspaceId.of(sandbox.workspaceId),
      SandboxKey.of(sandbox.key),
    );

    return (kept?.servers ?? []).map((each) => ({
      port: each.server.port,
      address: each.server.address,
      process: each.server.process,
      command: each.server.command,
      cwd: each.server.cwd,
      title: each.server.title,
      label: each.label,
    }));
  }

  async forgetKept(workspaceId: string, key: string): Promise<void> {
    await this.removeKept(
      WorkspaceId.of(workspaceId),
      SandboxKey.of(key),
      () => true,
    );
  }

  private async removeKept(
    workspaceId: WorkspaceId,
    key: SandboxKey,
    forgets: (kept: KeptServers) => boolean,
  ): Promise<void> {
    await retried(async () => {
      const found = await this.kept.find(workspaceId, key);

      if (found && forgets(found)) {
        found.forget();
        await this.kept.remove(found);
      }
    });
  }

  async serversIn(
    workspaceId: string,
    key: string,
  ): Promise<readonly SandboxServerView[]> {
    const id = WorkspaceId.of(workspaceId);
    const sandboxKey = SandboxKey.of(key);
    const [open, kept] = await Promise.all([
      this.sandboxes.openFor(id, sandboxKey),
      this.kept.find(id, sandboxKey),
    ]);
    const listening = open ? await this.reports.find(open.id) : null;
    const running = (listening?.ports ?? []).map((each) =>
      viewOf(each, kept?.labelOf(each) ?? null, 'running'),
    );
    const stopped = (kept?.servers ?? [])
      .filter((each) => !listening?.listensOn(each.port))
      .map((each) => viewOf(each.server, each.label, 'stopped'));

    return [...running, ...stopped];
  }

  async start(
    workspaceId: string,
    key: string,
    port: number,
  ): Promise<ServerStart> {
    const asked = ListeningPort.numberOf(port);
    const id = WorkspaceId.of(workspaceId);
    const sandboxKey = SandboxKey.of(key);
    const [open, kept] = await Promise.all([
      this.sandboxes.openFor(id, sandboxKey),
      this.kept.find(id, sandboxKey),
    ]);

    const server = kept?.serverOn(asked);

    if (!server) {
      throw new NoKeptServerOnPortError(asked);
    }

    if (!open) {
      await this.attached.open(workspaceId, key, this.clock.now());
      return 'opening';
    }

    if ((await this.reports.find(open.id))?.listensOn(asked)) {
      return 'running';
    }

    const hostId = await this.attached.readyOn(open.id.value);

    if (!nonEmpty(hostId) || !server.keptIn(open.id)) {
      return 'opening';
    }

    const answer = await this.tunnels.startServer(hostId, open.id.value, asked);

    if (!answer) {
      throw new SandboxNotRunningError(key);
    }

    if (answer.error !== null) {
      throw new ServerDidNotStartError(asked, answer.error);
    }

    return answer.running ? 'running' : 'started';
  }
}
