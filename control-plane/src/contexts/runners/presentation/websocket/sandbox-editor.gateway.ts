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
import type { EditorConnectionDto } from '@runners/application/dto/sandbox-editor.dto';
import {
  EDITOR_SESSIONS,
  type EditorSessionsPort,
} from '@runners/application/ports/editor-sessions.port';
import { EditorSession } from '@runners/presentation/websocket/editor-session';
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

const CONNECT_PATH = `/${API_PREFIX}/sandboxes/connect`;

const MAX_MESSAGE_BYTES = 4 * 1024 * 1024;

const ticketOf = (url: URL): EditorConnectionDto | null => {
  const sandboxId = url.searchParams.get('sandbox')?.trim() ?? '';
  const holder = url.searchParams.get('holder')?.trim() ?? '';

  return sandboxId && holder ? { sandboxId, holder } : null;
};

@Injectable()
export class SandboxEditorGateway
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  private readonly sockets = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_MESSAGE_BYTES,
  });
  private readonly sessions = new Set<EditorSession>();
  private readonly connected = new Set<string>();

  constructor(
    private readonly adapters: HttpAdapterHost,
    @Inject(EDITOR_SESSIONS) private readonly editors: EditorSessionsPort,
    @Inject(SESSION_READER) private readonly people: SessionReaderPort,
    private readonly doors: SandboxDoors,
    @Inject(LOGGER) private readonly logger: LoggerPort,
  ) {}

  onApplicationBootstrap(): void {
    listenForUpgrades(this.adapters, (request, socket, head) => {
      if (upgradeUrl(request).pathname === CONNECT_PATH) {
        void this.connect(request, socket, head);
      }
    });
  }

  beforeApplicationShutdown(): void {
    for (const session of this.sessions) {
      session.close(1001, 'Spotlight restarts. Please connect again.');
    }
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

    const held = ticketOf(upgradeUrl(request));

    if (!held) {
      refuseUpgrade(
        socket,
        400,
        'Name a sandbox and a holder: ?sandbox=<id>&holder=<holder>.',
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

    if (this.connected.has(held.holder)) {
      refuseUpgrade(
        socket,
        409,
        `The editor lease ${held.holder} has a socket already. Please connect again.`,
      );
      return;
    }

    this.connected.add(held.holder);

    let admitted: boolean;
    let mayOpen: boolean;
    try {
      admitted = await this.editors.admits(held);
      mayOpen =
        admitted && (await this.doors.opensTo(person.id, held.sandboxId));
    } catch (error) {
      this.connected.delete(held.holder);
      this.logger.warn(
        { sandboxId: held.sandboxId, error },
        'Could not read the editor lease of a sandbox',
      );
      refuseUpgrade(
        socket,
        503,
        'Sorry, the sandbox could not be opened. Please try again.',
      );
      return;
    }

    if (!admitted) {
      this.connected.delete(held.holder);
      refuseUpgrade(
        socket,
        404,
        `No editor lease ${held.holder} on sandbox ${held.sandboxId}. Please connect again.`,
      );
      return;
    }

    if (!mayOpen) {
      this.connected.delete(held.holder);
      refuseUpgrade(socket, 403, CLOSED_FOR.refused.reason);
      return;
    }

    if (!socket.writable) {
      this.connected.delete(held.holder);
      socket.destroy();
      await this.editors.release(held).catch(() => {});
      return;
    }

    let upgraded = false;
    socket.once('close', () => {
      if (!upgraded) {
        this.connected.delete(held.holder);
        void this.editors.release(held).catch(() => {});
      }
    });

    this.sockets.handleUpgrade(request, socket, head, (websocket) => {
      upgraded = true;
      const session = new EditorSession(
        websocket,
        held,
        this.editors,
        this.doors.visit(request, person.id, held.sandboxId),
        this.logger,
      );
      this.sessions.add(session);
      void session.run().finally(() => {
        this.sessions.delete(session);
        this.connected.delete(held.holder);
      });
    });
  }
}
