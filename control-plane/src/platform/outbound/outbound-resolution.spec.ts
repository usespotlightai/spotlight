import { createServer, type Server } from 'node:http';

import { HostResolution } from '@platform/outbound/host-resolution';
import { OutboundResolution } from '@platform/outbound/outbound-resolution';
import { portOf } from '@platform/testing/port-of.fake-spec';
import { getGlobalDispatcher } from 'undici';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let server: Server;
let port: number;

beforeAll(async () => {
  server = createServer((_request, response) => response.end('reached'));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  port = portOf(server);
});

afterAll(async () => {
  await new Promise((done) => server.close(done));
});

describe('OutboundResolution', () => {
  // The incident: every lookup of api.github.com in the long-lived process failed with EAI_AGAIN, while a fresh one answered (R11-P1-94).
  it('lets the process’s own fetch reach a host its system resolver cannot resolve, through a fresh resolver', async () => {
    const resolution = new HostResolution(
      (hostname, _options, done) =>
        done(
          Object.assign(new Error(`getaddrinfo EAI_AGAIN ${hostname}`), {
            code: 'EAI_AGAIN',
          }),
          [],
        ),
      async () => [{ address: '127.0.0.1', family: 4 }],
    );
    const installed = new OutboundResolution(resolution);
    installed.onModuleInit();

    try {
      const response = await fetch(`http://github.invalid:${port}/`);

      expect(await response.text()).toBe('reached');
    } finally {
      await installed.onApplicationShutdown();
    }
  });

  it('gives fetch back the dispatcher it had once the app shuts down', async () => {
    const installed = new OutboundResolution(
      new HostResolution((hostname, _options, done) =>
        done(
          Object.assign(new Error(`getaddrinfo EAI_AGAIN ${hostname}`), {
            code: 'EAI_AGAIN',
          }),
          [],
        ),
      ),
    );
    const before = getGlobalDispatcher();
    installed.onModuleInit();
    expect(getGlobalDispatcher()).not.toBe(before);

    await installed.onApplicationShutdown();

    expect(getGlobalDispatcher()).toBe(before);
  });
});
