import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';

import {
  SESSION_READER,
  type SessionReaderPort,
} from '@identity/application/ports/session-reader.port';
import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { API_PREFIX } from '@platform/http/routes';
import {
  listenForUpgrades,
  refuseUpgrade,
  sameOrigin,
  upgradeUrl,
} from '@platform/websocket/upgrades';
import type { SandboxForwardDto } from '@runners/application/dto/sandbox-forward.dto';
import {
  FORWARD_SESSIONS,
  type ForwardSessionsPort,
  type ForwardTicket,
} from '@runners/application/ports/forward-sessions.port';
import { ForwardLease } from '@runners/presentation/websocket/forward-lease';
import { ForwardStream } from '@runners/presentation/websocket/forward-stream';
import {
  CLOSED_FOR,
  SandboxDoors,
} from '@runners/presentation/websocket/sandbox-doors';
import { upgradePerson } from '@runners/presentation/websocket/upgrade-person';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';
import { WebSocketServer } from 'ws';

const FORWARD_PATH = `/${API_PREFIX}/sandboxes/forward`;

const MAX_MESSAGE_BYTES = 4 * 1024 * 1024;

export const MAX_STREAMS_PER_FORWARD = 32;

const portIn = (value: string | null): number | null => {
  const text = value?.trim() ?? '';
  const port = Number(text);

  return text !== '' && Number.isInteger(port) ? port : null;
};

const askedIn = (url: URL): SandboxForwardDto | null => {
  const sandboxId = url.searchParams.get('sandbox')?.trim() ?? '';
  const holder = url.searchParams.get('holder')?.trim() ?? '';
  const port = portIn(url.searchParams.get('port'));

  return sandboxId && holder && port !== null
    ? { sandboxId, holder, port }
    : null;
};

const leaseKeyOf = (forward: ForwardTicket): string =>
  `${forward.sandboxId}/${forward.holder}/${forward.port}/${forward.person}`;

@Injectable()
export class SandboxForwardGateway
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  private readonly sockets = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_MESSAGE_BYTES,
  });
  private readonly leases = new Map<string, ForwardLease>();

  constructor(
    private readonly adapters: HttpAdapterHost,
    @Inject(FORWARD_SESSIONS) private readonly forwards: ForwardSessionsPort,
    @Inject(SESSION_READER) private readonly people: SessionReaderPort,
    private readonly doors: SandboxDoors,
    @Inject(LOGGER) private readonly logger: LoggerPort,
  ) {}

  onApplicationBootstrap(): void {
    listenForUpgrades(this.adapters, (request, socket, head) => {
      if (upgradeUrl(request).pathname === FORWARD_PATH) {
        void this.connect(request, socket, head);
      }
    });
  }

  beforeApplicationShutdown(): void {
    for (const lease of this.leases.values()) {
      lease.close(1001, 'Spotlight restarts. Please connect again.');
    }
    this.leases.clear();
    this.sockets.close();
  }

  private async connect(
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ): Promise<void> {
    if (!sameOrigin(request)) {
      refuseUpgrade(
        socket,
        403,
        'A page of another site cannot open a sandbox.',
      );
      return;
    }

    const asked = askedIn(upgradeUrl(request));

    if (!asked) {
      refuseUpgrade(
        socket,
        400,
        'Name a sandbox, a holder and a port: ?sandbox=<id>&holder=<holder>&port=<port>.',
      );
      return;
    }

    const person = await upgradePerson(
      request,
      socket,
      this.people,
      this.logger,
    );

    if (!person) {
      return;
    }

    const ticket: ForwardTicket = { ...asked, person: person.id };

    let admitted: boolean;
    let mayOpen: boolean;
    try {
      admitted = await this.forwards.admits(ticket);
      mayOpen =
        admitted && (await this.doors.opensTo(person.id, asked.sandboxId));
    } catch (error) {
      this.logger.warn(
        { sandboxId: asked.sandboxId, error },
        'Could not read the forward lease of a sandbox',
      );
      refuseUpgrade(
        socket,
        503,
        'Sorry, the sandbox could not be opened. Please try again.',
      );
      return;
    }

    if (!admitted) {
      refuseUpgrade(
        socket,
        404,
        `No forward ${asked.holder} of port ${asked.port} on sandbox ${asked.sandboxId}. Please forward the server again.`,
      );
      return;
    }

    if (!mayOpen) {
      refuseUpgrade(socket, 403, CLOSED_FOR.refused.reason);
      return;
    }

    if (
      (this.leases.get(leaseKeyOf(ticket))?.streamCount ?? 0) >=
      MAX_STREAMS_PER_FORWARD
    ) {
      refuseUpgrade(
        socket,
        429,
        `This forward has ${MAX_STREAMS_PER_FORWARD} open connections. Please close some and try again.`,
      );
      return;
    }

    if (!socket.writable) {
      socket.destroy();
      return;
    }

    this.sockets.handleUpgrade(request, socket, head, (websocket) => {
      const lease = this.leaseOf(ticket);
      const stream = new ForwardStream(
        websocket,
        ticket,
        this.forwards,
        this.doors.session(request, person.id),
        this.logger,
      );

      lease.add(stream);
      void stream.run().finally(() => lease.remove(stream));
    });
  }

  private leaseOf(forward: ForwardTicket): ForwardLease {
    const key = leaseKeyOf(forward);
    const found = this.leases.get(key);

    if (found) {
      return found;
    }

    const lease = new ForwardLease(
      forward,
      this.forwards,
      this.doors.access(forward.person, forward.sandboxId),
      this.logger,
      () => this.leases.delete(key),
    );
    this.leases.set(key, lease);
    return lease;
  }
}
