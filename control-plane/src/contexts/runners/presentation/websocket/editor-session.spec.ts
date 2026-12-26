import { PassThrough } from 'node:stream';

import type { Refusal } from '@platform/access/access-rechecks';
import type { EditorSessionsPort } from '@runners/application/ports/editor-sessions.port';
import { EditorSession } from '@runners/presentation/websocket/editor-session';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';

const CONNECTION = { sandboxId: 'sandbox_1', holder: 'conn_1' };

const OPEN = { open: true, ready: true };

const servers: WebSocketServer[] = [];

afterEach(() => {
  for (const each of servers.splice(0)) {
    each.close();
  }
});

const pair = async (): Promise<{ server: WebSocket; client: WebSocket }> => {
  const sockets = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  servers.push(sockets);
  await new Promise<void>((done) => sockets.once('listening', done));
  const address = sockets.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const accepted = new Promise<WebSocket>((done) =>
    sockets.once('connection', done),
  );
  const client = new WebSocket(`ws://127.0.0.1:${port}`);
  await new Promise<void>((done) => client.once('open', () => done()));

  return { server: await accepted, client };
};

const until = async (check: () => boolean) => {
  for (let tries = 0; tries < 200 && !check(); tries++) {
    await new Promise((done) => setTimeout(done, 5));
  }
  expect(check()).toBe(true);
};

const sessionWith = async (
  overrides: Partial<Pick<EditorSessionsPort, 'renew' | 'reattach'>> = {},
  activityMs = 40,
  refusal: () => Refusal | null = () => null,
  host = new PassThrough(),
  confirmed: () => boolean = () => true,
) => {
  const { server, client } = await pair();
  const editors = {
    stateOf: vi.fn(async () => OPEN),
    stream: vi.fn(async () => host),
    renew: vi.fn(overrides.renew ?? (async () => OPEN)),
    reattach: vi.fn(overrides.reattach ?? (async () => OPEN)),
    release: vi.fn(async () => {}),
  };
  const closed: number[] = [];
  const reasons: string[] = [];
  client.on('close', (code, reason) => {
    closed.push(code);
    reasons.push(reason.toString());
  });
  const session = new EditorSession(
    server,
    CONNECTION,
    partial<EditorSessionsPort>({ ...editors, renewEvery: () => 10 }),
    {
      refusal: async () => refusal(),
      get confirmed() {
        return confirmed();
      },
    },
    partial<LoggerPort>({ warn: vi.fn() }),
    {
      renewMs: 10,
      pollMs: 5,
      startWaitMs: 1_000,
      hostWaitMs: 1_000,
      activityMs,
      pingMs: 10_000,
    },
  );

  return { client, editors, closed, reasons, session, running: session.run() };
};

describe('EditorSession', () => {
  it('lets go of the lease while the editor is idle, and holds it again when it comes back', async () => {
    const { client, editors, closed, session, running } = await sessionWith();

    await until(() => editors.release.mock.calls.length === 1);

    client.send(Buffer.from('SSH-2.0'));
    await until(() => editors.reattach.mock.calls.length > 0);

    expect(closed).toEqual([]);
    session.close(1000, 'done');
    await running;
  });

  it('holds the sandbox again when a held lease cannot be renewed', async () => {
    const { client, editors, closed, session, running } = await sessionWith(
      { renew: async () => null },
      10_000,
    );

    client.send(Buffer.from('SSH-2.0'));
    await until(() => editors.renew.mock.calls.length > 0);
    await until(() => editors.reattach.mock.calls.length > 0);

    expect(closed).toEqual([]);
    session.close(1000, 'done');
    await running;
  });

  it('takes its lease anew only once the access is confirmed', async () => {
    let answers = false;
    const { client, editors, closed, session, running } = await sessionWith(
      { renew: async () => null },
      10_000,
      () => null,
      new PassThrough(),
      () => answers,
    );

    client.send(Buffer.from('SSH-2.0'));
    await until(() => editors.renew.mock.calls.length > 2);
    expect(editors.reattach).not.toHaveBeenCalled();
    expect(closed).toEqual([]);

    answers = true;
    await until(() => editors.reattach.mock.calls.length > 0);
    session.close(1000, 'done');
    await running;
  });

  it.each([
    [
      'signed-out',
      4401,
      'Your session ended. Please sign in, and connect again.',
    ],
    ['refused', 4403, 'You do not have access to this sandbox now.'],
    [
      'unanswered',
      4503,
      'Sorry, Spotlight could not check your access. Please try again.',
    ],
  ] as const)(
    'closes, says why and lets go of the lease when the answer is %s',
    async (refusal, code, reason) => {
      let now: Refusal | null = null;
      const { client, editors, closed, reasons, running } = await sessionWith(
        {},
        10_000,
        () => now,
      );

      client.send(Buffer.from('SSH-2.0'));
      await until(() => editors.renew.mock.calls.length > 1);
      expect(closed).toEqual([]);

      now = refusal;
      await running;
      await until(() => closed.length === 1);

      expect(closed).toEqual([code]);
      expect(reasons).toEqual([reason]);
      expect(editors.release).toHaveBeenCalledTimes(1);
    },
  );

  it('passes nothing on once it closes, also where the other side does not answer the close', async () => {
    const host = new PassThrough();
    let now: Refusal | null = null;
    const { client, editors, running } = await sessionWith(
      {},
      10_000,
      () => now,
      host,
    );
    const passed: string[] = [];
    host.on('data', (data: Buffer) => passed.push(data.toString()));
    client.send(Buffer.from('before'));
    await until(() => passed.length === 1);

    client.pause();
    now = 'refused';
    await running;
    client.send(Buffer.from('after'));
    await new Promise((done) => setTimeout(done, 50));

    expect(passed).toEqual(['before']);
    expect(host.destroyed).toBe(true);
    expect(editors.release).toHaveBeenCalledTimes(1);
    client.terminate();
  });

  it('closes with 4410 when the sandbox cannot be held again', async () => {
    const { client, closed, running } = await sessionWith(
      { renew: async () => null, reattach: async () => null },
      10_000,
    );

    client.send(Buffer.from('SSH-2.0'));
    await until(() => closed.length === 1);

    expect(closed).toEqual([4410]);
    await running;
  });
});
