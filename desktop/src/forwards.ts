import { createServer, type Server, type Socket } from 'node:net';

import { notStartedResponse, startingResponse } from './starting-page';

export interface Forward {
  readonly sandboxId: string;
  readonly holder: string;
  readonly port: number;
}

export interface ForwardSocket {
  binaryType: string;
  send(data: Uint8Array): void;
  close(): void;
  addEventListener(type: 'open' | 'close', listener: () => void): void;
  addEventListener(
    type: 'message',
    listener: (event: { readonly data: unknown }) => void,
  ): void;
}

export interface ForwardLink {
  grant(task: string, port: number): Promise<Forward | null>;
  dial(forward: Forward): Promise<ForwardSocket>;
}

export const FORWARDS_PATH = '/api/server-forwards';

const REGRANT_MS = 5_000;

const STARTING_GRANT_MS = 1_500;

const STARTING_LIMIT_MS = 300_000;

const REQUEST_END = '\r\n\r\n';

const listening = (server: Server, port: number): Promise<number | null> =>
  new Promise((done) => {
    const failed = () => done(null);
    server.once('error', failed);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', failed);
      const address = server.address();
      done(typeof address === 'object' && address ? address.port : null);
    });
  });

export const forwardPathOf = (forward: Forward): string =>
  `/api/sandboxes/forward?${new URLSearchParams({
    sandbox: forward.sandboxId,
    holder: forward.holder,
    port: String(forward.port),
  }).toString()}`;

class LocalForward {
  private askedAt = Date.now();
  private startingSince = Date.now();
  private regranting: Promise<boolean> | null = null;
  private readonly sockets = new Set<Socket>();
  private readonly task: string;
  private readonly port: number;
  private forward: Forward | null;
  private readonly link: ForwardLink;
  private readonly server: Server;
  readonly localPort: number;

  private constructor(
    task: string,
    port: number,
    forward: Forward | null,
    link: ForwardLink,
    server: Server,
    localPort: number,
  ) {
    this.task = task;
    this.port = port;
    this.forward = forward;
    this.link = link;
    this.server = server;
    this.localPort = localPort;
    server.on('connection', (socket) => this.accept(socket));
  }

  static async open(
    task: string,
    port: number,
    link: ForwardLink,
    starting: boolean,
  ): Promise<LocalForward | null> {
    const forward = await link.grant(task, port).catch(() => null);

    if (!forward && !starting) {
      return null;
    }

    const server = createServer({ pauseOnConnect: true });
    const localPort =
      (await listening(server, port)) ?? (await listening(server, 0));

    if (localPort === null) {
      server.close();
      return null;
    }

    return new LocalForward(task, port, forward, link, server, localPort);
  }

  waitForStart(): void {
    this.startingSince = Date.now();
    this.forward = null;
    this.askedAt = 0;
  }

  get url(): string {
    return `http://localhost:${this.localPort}`;
  }

  close(): void {
    this.server.close();
    for (const socket of this.sockets) {
      socket.destroy();
    }
  }

  private accept(socket: Socket): void {
    this.sockets.add(socket);
    socket.once('close', () => this.sockets.delete(socket));
    socket.on('error', () => socket.destroy());
    void this.carry(socket);
  }

  private async carry(socket: Socket): Promise<void> {
    if (this.forward || (await this.regrant(STARTING_GRANT_MS))) {
      await this.pipe(socket, false);
    } else {
      this.answerStarting(socket);
    }
  }

  private answerStarting(socket: Socket): void {
    const answered =
      Date.now() - this.startingSince < STARTING_LIMIT_MS
        ? startingResponse(this.port)
        : notStartedResponse(this.port);
    let request = '';
    const answer = (chunk: Buffer) => {
      request += chunk.toString('latin1');
      if (request.includes(REQUEST_END)) {
        socket.off('data', answer);
        socket.end(answered);
      }
    };

    socket.on('data', answer);
    socket.resume();
  }

  private async pipe(socket: Socket, retried: boolean): Promise<void> {
    const forward = this.forward;
    if (!forward) {
      socket.destroy();
      return;
    }

    let websocket: ForwardSocket;
    try {
      websocket = await this.link.dial(forward);
    } catch {
      socket.destroy();
      return;
    }

    let opened = false;
    websocket.binaryType = 'arraybuffer';
    const send = (chunk: Buffer) => websocket.send(Uint8Array.from(chunk));

    websocket.addEventListener('open', () => {
      opened = true;
      socket.on('data', send);
      socket.resume();
    });
    websocket.addEventListener('message', (event) => {
      if (event.data instanceof ArrayBuffer) {
        socket.write(Buffer.from(event.data));
      }
    });
    websocket.addEventListener('close', () => {
      socket.off('data', send);

      if (opened || retried || socket.destroyed) {
        socket.end();
        return;
      }

      void this.regrant(REGRANT_MS).then(async (granted) => {
        if (granted) {
          await this.pipe(socket, true);
        } else {
          this.answerStarting(socket);
        }
      });
    });
    socket.once('close', () => websocket.close());
  }

  private regrant(gap: number): Promise<boolean> {
    if (Date.now() - this.askedAt < gap) {
      return Promise.resolve(this.forward !== null);
    }

    this.regranting ??= this.link
      .grant(this.task, this.port)
      .then((forward) => {
        this.askedAt = Date.now();
        this.forward = forward;
        return forward !== null;
      })
      .catch(() => false)
      .finally(() => {
        this.regranting = null;
      });

    return this.regranting;
  }
}

export class LocalForwards {
  private readonly open = new Map<string, Promise<LocalForward | null>>();
  private readonly link: ForwardLink;

  constructor(link: ForwardLink) {
    this.link = link;
  }

  async forward(
    task: string,
    port: number,
    starting = false,
  ): Promise<string | null> {
    const key = `${task}:${port}`;
    const found = this.open.get(key);

    if (found) {
      const forward = await found;
      if (forward) {
        if (starting) {
          forward.waitForStart();
        }
        return forward.url;
      }
    }

    const opening = LocalForward.open(task, port, this.link, starting).catch(
      () => null,
    );
    this.open.set(key, opening);
    const forward = await opening;

    if (!forward) {
      this.open.delete(key);
    }

    return forward?.url ?? null;
  }

  async closeAll(): Promise<void> {
    const all = [...this.open.values()];
    this.open.clear();
    for (const forward of await Promise.all(all)) {
      forward?.close();
    }
  }
}
