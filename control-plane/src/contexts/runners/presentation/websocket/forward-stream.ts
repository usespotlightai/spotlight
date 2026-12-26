import type { Duplex } from 'node:stream';

import type { AccessRecheck } from '@platform/access/access-rechecks';
import type {
  ForwardSessionsPort,
  ForwardTicket,
} from '@runners/application/ports/forward-sessions.port';
import { CLOSED_FOR } from '@runners/presentation/websocket/sandbox-doors';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { createWebSocketStream, type WebSocket } from 'ws';

const HOST_UNREACHABLE = 4502;

export interface ForwardTiming {
  readonly pollMs: number;
  readonly hostWaitMs: number;
  readonly pingMs: number;
}

const FORWARD_TIMING: ForwardTiming = {
  pollMs: 1_000,
  hostWaitMs: 15_000,
  pingMs: 30_000,
};

export class ForwardStream {
  private readonly viewer: Duplex;
  private server: Duplex | null = null;
  private closed = false;

  constructor(
    private readonly websocket: WebSocket,
    private readonly forward: ForwardTicket,
    private readonly forwards: ForwardSessionsPort,
    private readonly session: AccessRecheck,
    private readonly logger: LoggerPort,
    private readonly timing: ForwardTiming = FORWARD_TIMING,
  ) {
    this.viewer = createWebSocketStream(websocket);
    this.viewer.on('error', () => {});
    websocket.once('close', () => {
      this.closed = true;
    });
  }

  async run(): Promise<void> {
    const pinging = setInterval(
      () => this.websocket.ping(),
      this.timing.pingMs,
    );

    try {
      const server = await this.reached();

      if (!server) {
        this.close(
          HOST_UNREACHABLE,
          'The host of the sandbox is not connected. Please try again.',
        );
        return;
      }

      await this.join(server);
    } catch (error) {
      this.logger.warn(
        { sandboxId: this.forward.sandboxId, error },
        'A forward connection failed',
      );
      this.close(1011, 'Sorry, the connection to the sandbox failed.');
    } finally {
      clearInterval(pinging);
      this.viewer.destroy();
    }
  }

  close(code: number, reason: string): void {
    this.closed = true;
    if (
      this.websocket.readyState === this.websocket.OPEN ||
      this.websocket.readyState === this.websocket.CONNECTING
    ) {
      this.websocket.close(code, reason);
    }
    // The other side may take its time to answer the close, and nothing goes through until then.
    this.server?.destroy();
  }

  // Each socket has the session it was opened with, also where several share a lease.
  async checkSession(): Promise<void> {
    const refusal = await this.session.refusal();

    if (refusal) {
      const { code, reason } = CLOSED_FOR[refusal];
      this.close(code, reason);
    }
  }

  private async reached(): Promise<Duplex | null> {
    const until = Date.now() + this.timing.hostWaitMs;

    while (!this.closed) {
      const server = await this.forwards.stream(this.forward);

      if (server || Date.now() >= until) {
        return server;
      }

      await new Promise((done) => setTimeout(done, this.timing.pollMs));
    }

    return null;
  }

  private join(server: Duplex): Promise<void> {
    this.server = server;
    return new Promise((done) => {
      let finished = false;
      const finish = () => {
        if (finished) {
          return;
        }
        finished = true;
        server.destroy();
        this.close(1000, 'The server closed the connection.');
        done();
      };

      this.viewer.pipe(server, { end: false });
      server.pipe(this.viewer, { end: false });
      for (const stream of [server, this.viewer]) {
        stream.once('end', finish);
        stream.once('close', finish);
        stream.once('error', finish);
      }

      if (this.closed) {
        finish();
      }
    });
  }
}
