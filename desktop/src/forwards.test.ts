import { connect, createServer, type Server } from 'node:net';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  type Forward,
  type ForwardSocket,
  forwardPathOf,
  LocalForwards,
} from './forwards';

type Listener = (event: { readonly data: unknown }) => void;

class FakeSocket implements ForwardSocket {
  binaryType = 'blob';
  readonly sent: string[] = [];
  private readonly listeners = new Map<string, Listener[]>();

  addEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  open(): void {
    this.emit('open', null);
  }

  reply(text: string): void {
    this.emit('message', new TextEncoder().encode(text).buffer);
  }

  send(data: Uint8Array): void {
    this.sent.push(new TextDecoder().decode(data));
  }

  close(): void {
    this.emit('close', null);
  }

  private emit(type: string, data: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener({ data });
    }
  }
}

const freePort = (): Promise<number> =>
  new Promise((done) => {
    const server = createServer();
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() =>
        done(typeof address === 'object' && address ? address.port : 0),
      );
    });
  });

const FORWARD: Forward = { sandboxId: 'sandbox_1', holder: 'fwd_1', port: 0 };

const opened: LocalForwards[] = [];
const taken: Server[] = [];

afterEach(async () => {
  for (const each of opened.splice(0)) {
    await each.closeAll();
  }
  for (const each of taken.splice(0)) {
    each.close();
  }
});

const forwardsWith = (
  sockets: FakeSocket[],
  forward: Forward | null,
  later: Forward | null = forward,
) => {
  let asked = 0;
  const link = {
    grant: vi.fn(async () => (asked++ === 0 ? forward : later)),
    dial: vi.fn(async (): Promise<ForwardSocket> => {
      const next = sockets.shift();
      if (!next) {
        throw new Error('no socket left');
      }
      return next;
    }),
  };
  const forwards = new LocalForwards(link);
  opened.push(forwards);
  return { forwards, link };
};

const fetched = (port: number): Promise<string> =>
  new Promise((done) => {
    const client = connect(port, '127.0.0.1');
    let received = '';
    client.on('data', (data) => {
      received += data.toString();
    });
    client.on('end', () => done(received));
    client.write('GET / HTTP/1.1\r\nHost: localhost\r\n\r\n');
  });

const later = (ms: number) => {
  const now = Date.now();
  vi.spyOn(Date, 'now').mockReturnValue(now + ms);
};

const until = async (check: () => boolean) => {
  for (let tries = 0; tries < 100 && !check(); tries++) {
    await new Promise((done) => setTimeout(done, 10));
  }
  expect(check()).toBe(true);
};

describe('forwardPathOf', () => {
  it('names the sandbox, the holder and the port', () => {
    expect(forwardPathOf({ ...FORWARD, port: 5173 })).toBe(
      '/api/sandboxes/forward?sandbox=sandbox_1&holder=fwd_1&port=5173',
    );
  });
});

describe('LocalForwards', () => {
  it('listens on the server’s own port and pipes each connection through its own socket', async () => {
    const port = await freePort();
    const socket = new FakeSocket();
    const { forwards, link } = forwardsWith([socket], { ...FORWARD, port });

    expect(await forwards.forward('task_1', port)).toBe(
      `http://localhost:${port}`,
    );
    expect(link.grant).toHaveBeenCalledWith('task_1', port);

    const client = connect(port, '127.0.0.1');
    const received: string[] = [];
    client.on('data', (data) => received.push(data.toString()));
    client.write('GET / HTTP/1.1\r\n\r\n');

    await until(() => link.dial.mock.calls.length === 1);
    expect(socket.sent).toEqual([]);
    socket.open();
    await until(() => socket.sent.join('') === 'GET / HTTP/1.1\r\n\r\n');

    socket.reply('HTTP/1.1 200 OK\r\n\r\n');
    await until(() => received.join('') === 'HTTP/1.1 200 OK\r\n\r\n');
    client.destroy();
  });

  it('keeps one forward for a task and a port', async () => {
    const port = await freePort();
    const { forwards, link } = forwardsWith([], { ...FORWARD, port });

    const first = await forwards.forward('task_1', port);

    expect(await forwards.forward('task_1', port)).toBe(first);
    expect(link.grant).toHaveBeenCalledTimes(1);
  });

  it('listens on another port when the server’s own port is taken', async () => {
    const port = await freePort();
    const busy = createServer();
    taken.push(busy);
    await new Promise<void>((done) => busy.listen(port, '127.0.0.1', done));
    const { forwards } = forwardsWith([], { ...FORWARD, port });

    const url = await forwards.forward('task_1', port);

    expect(url).toMatch(/^http:\/\/localhost:\d+$/);
    expect(url).not.toBe(`http://localhost:${port}`);
  });

  it('dials again once when a socket closes before it opens', async () => {
    const port = await freePort();
    const refused = new FakeSocket();
    const second = new FakeSocket();
    const { forwards, link } = forwardsWith([refused, second], {
      ...FORWARD,
      port,
    });
    await forwards.forward('task_1', port);

    const client = connect(port, '127.0.0.1');
    client.write('hello');
    await until(() => link.dial.mock.calls.length === 1);
    refused.close();
    await until(() => link.dial.mock.calls.length === 2);
    second.open();

    await until(() => second.sent.join('') === 'hello');
    expect(link.grant).toHaveBeenCalledTimes(1);
    client.destroy();
  });

  it('shows the starting page when a forward that worked is asked to wait for a start again', async () => {
    const port = await freePort();
    const { forwards, link } = forwardsWith([], { ...FORWARD, port }, null);
    await forwards.forward('task_1', port);

    await forwards.forward('task_1', port, true);
    const page = await fetched(port);

    expect(page).toContain(`Starting server on port ${port}`);
    expect(link.grant).toHaveBeenCalledTimes(2);
    expect(link.dial).not.toHaveBeenCalled();
  });

  it('shows the starting page when the server stopped and the grant is refused again', async () => {
    const port = await freePort();
    const refused = new FakeSocket();
    const { forwards, link } = forwardsWith(
      [refused],
      { ...FORWARD, port },
      null,
    );
    await forwards.forward('task_1', port);

    later(6_000);
    const page = fetched(port);
    await until(() => link.dial.mock.calls.length === 1);
    refused.close();

    expect(await page).toContain(`Starting server on port ${port}`);
    expect(link.grant).toHaveBeenCalledTimes(2);
    vi.restoreAllMocks();
  });

  it('forwards nothing when the grant is refused', async () => {
    const { forwards } = forwardsWith([], null);

    expect(await forwards.forward('task_1', 5173)).toBeNull();
  });

  it('shows a page that reloads while a starting server does not listen, and the server once it does', async () => {
    const port = await freePort();
    const socket = new FakeSocket();
    const { forwards, link } = forwardsWith([socket], null, {
      ...FORWARD,
      port,
    });

    expect(await forwards.forward('task_1', port, true)).toBe(
      `http://localhost:${port}`,
    );

    const waiting = await fetched(port);
    expect(waiting).toMatch(/^HTTP\/1\.1 503 /);
    expect(waiting).toContain('X-Spotlight-Starting: true');
    expect(waiting).toContain("method: 'HEAD'");
    expect(waiting).toContain(`Starting server on port ${port}`);
    expect(link.dial).not.toHaveBeenCalled();

    later(2_000);
    const client = connect(port, '127.0.0.1');
    client.write('GET / HTTP/1.1\r\n\r\n');
    await until(() => link.dial.mock.calls.length === 1);
    socket.open();
    await until(() => socket.sent.join('') === 'GET / HTTP/1.1\r\n\r\n');
    expect(link.grant).toHaveBeenCalledTimes(2);
    client.destroy();
    vi.restoreAllMocks();
  });

  it('says the server did not start when it does not listen after five minutes', async () => {
    const port = await freePort();
    const { forwards } = forwardsWith([], null);
    await forwards.forward('task_1', port, true);

    later(301_000);
    const page = await fetched(port);

    expect(page).toContain(`Couldn’t start the server on port ${port}`);
    expect(page).toContain(`/tmp/spotlight-server-${port}.log`);
    expect(page).not.toContain('X-Spotlight-Starting');
    expect(page).not.toContain('<script>');
    vi.restoreAllMocks();
  });
});
