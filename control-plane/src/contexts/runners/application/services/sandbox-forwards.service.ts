import type { Duplex } from 'node:stream';

import type { SandboxForwardDto } from '@runners/application/dto/sandbox-forward.dto';
import type {
  AttachedSandbox,
  AttachedSandboxesPort,
  Attachment,
} from '@runners/application/ports/attached-sandboxes.port';
import type {
  ForwardSessionsPort,
  ForwardTicket,
} from '@runners/application/ports/forward-sessions.port';
import type { SandboxForwardsPort } from '@runners/application/ports/sandbox-forwards.port';
import type { SandboxTunnelsPort } from '@runners/application/ports/sandbox-tunnels.port';
import { NoServerOnPortError } from '@runners/domain/exceptions/no-server-on-port.error';
import { SandboxDrainedError } from '@runners/domain/exceptions/sandbox-drained.error';
import type { SandboxPortsRepository } from '@runners/domain/repositories/sandbox-ports.repository';
import type { SandboxRepository } from '@runners/domain/repositories/sandbox.repository';
import { ListeningPort } from '@runners/domain/value-objects/listening-port.vo';
import { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const forwardOf = (ticket: ForwardTicket): Attachment => ({
  kind: 'forward',
  holder: ticket.holder,
  person: ticket.person,
  port: ticket.port,
});

export class SandboxForwards
  implements SandboxForwardsPort, ForwardSessionsPort
{
  constructor(
    private readonly attached: AttachedSandboxesPort,
    private readonly sandboxes: SandboxRepository,
    private readonly reports: SandboxPortsRepository,
    private readonly tunnels: SandboxTunnelsPort,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
  ) {}

  async hold(
    workspaceId: string,
    key: string,
    port: number,
    person: string,
  ): Promise<SandboxForwardDto> {
    const asked = ListeningPort.numberOf(port);
    const open = await this.sandboxes.openFor(
      WorkspaceId.of(workspaceId),
      SandboxKey.of(key),
    );
    const reported = open ? await this.reports.find(open.id) : null;

    if (!open || !reported?.listensOn(asked)) {
      throw new NoServerOnPortError(asked);
    }

    const now = this.clock.now();
    const ticket = {
      sandboxId: open.id.value,
      holder: open.liveForwardOf(person, asked, now)?.id ?? this.ids.generate(),
      port: asked,
      person,
    };

    if (
      !(await this.attached.holdAttached(
        ticket.sandboxId,
        forwardOf(ticket),
        now,
      ))
    ) {
      throw new SandboxDrainedError(key);
    }

    return {
      sandboxId: ticket.sandboxId,
      holder: ticket.holder,
      port: ticket.port,
    };
  }

  async admits(ticket: ForwardTicket): Promise<boolean> {
    if (!ListeningPort.isNumber(ticket.port)) {
      return false;
    }

    const [held, found] = await Promise.all([
      this.attached.heldBy(
        ticket.sandboxId,
        forwardOf(ticket),
        this.clock.now(),
      ),
      this.reports.find(SandboxId.of(ticket.sandboxId)),
    ]);

    return held && (found?.listensOn(ticket.port) ?? false);
  }

  renew(ticket: ForwardTicket): Promise<AttachedSandbox | null> {
    return this.attached.renewAttached(
      ticket.sandboxId,
      forwardOf(ticket),
      this.clock.now(),
    );
  }

  reattach(ticket: ForwardTicket): Promise<AttachedSandbox | null> {
    return this.attached.holdAttached(
      ticket.sandboxId,
      forwardOf(ticket),
      this.clock.now(),
    );
  }

  release(ticket: ForwardTicket): Promise<void> {
    return this.attached.releaseAttached(
      ticket.sandboxId,
      forwardOf(ticket),
      this.clock.now(),
    );
  }

  async stream(ticket: ForwardTicket): Promise<Duplex | null> {
    const hostId = await this.attached.readyOn(ticket.sandboxId);

    return nonEmpty(hostId)
      ? this.tunnels.openPort(hostId, ticket.sandboxId, ticket.port)
      : null;
  }

  renewEvery(): number {
    return this.attached.renewEvery();
  }
}
