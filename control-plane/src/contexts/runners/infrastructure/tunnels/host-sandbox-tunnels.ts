import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';

import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { bearerIn, TRUST_HEADER } from '@platform/http/bearer';
import { API_PREFIX } from '@platform/http/routes';
import {
  DialBackTunnels,
  type TunnelRoute,
} from '@platform/websocket/dial-back-tunnels';
import type { TunnelDirectory } from '@platform/websocket/tunnel-directory';
import type {
  SandboxTunnelsPort,
  ServerStartAnswer,
} from '@runners/application/ports/sandbox-tunnels.port';
import { HostAdmission } from '@runners/application/services/host-admission.service';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';

const TUNNEL_PATH = new RegExp(
  `^/${API_PREFIX}/hosts/([^/]+)/tunnel(?:/([^/]+))?$`,
);

const MAX_START_ANSWER = 4096;

const START_WAIT_MS = 15_000;

const parsedOf = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const answerIn = (text: string): ServerStartAnswer => {
  const parsed = parsedOf(text);

  if (typeof parsed !== 'object' || parsed === null) {
    return {
      started: false,
      running: false,
      error: `the sandbox answered ${JSON.stringify(text.slice(0, 200))}`,
    };
  }

  const error =
    'error' in parsed && typeof parsed.error === 'string' ? parsed.error : '';
  const running = 'running' in parsed && parsed.running === true;
  const started = 'started' in parsed && parsed.started === true;

  if (error === '' && !running && !started) {
    return { started, running, error: 'the sandbox gave no answer' };
  }

  return { started, running, error: error === '' ? null : error };
};

const readAll = (stream: Duplex): Promise<string> =>
  new Promise((done) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const finish = () => {
      clearTimeout(timer);
      done(Buffer.concat(chunks).toString('utf8').trim());
    };
    const timer = setTimeout(() => {
      stream.destroy();
      finish();
    }, START_WAIT_MS);

    stream.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_START_ANSWER) {
        stream.destroy();
        return;
      }
      chunks.push(chunk);
    });
    stream.once('end', finish);
    stream.once('close', finish);
    stream.once('error', finish);
  });

const header = (request: IncomingMessage, name: string): string | undefined => {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
};

export const HOST_TUNNEL_DIRECTORY = Symbol('HOST_TUNNEL_DIRECTORY');

const routeOf = (pathname: string): TunnelRoute | null => {
  const matched = TUNNEL_PATH.exec(pathname);

  return matched
    ? {
        peer: decodeURIComponent(matched[1]),
        stream: matched[2] ? decodeURIComponent(matched[2]) : null,
      }
    : null;
};

@Injectable()
export class HostSandboxTunnels
  implements
    SandboxTunnelsPort,
    OnApplicationBootstrap,
    BeforeApplicationShutdown
{
  private readonly tunnels: DialBackTunnels;

  constructor(
    private readonly adapters: HttpAdapterHost,
    admission: HostAdmission,
    @Inject(HOST_TUNNEL_DIRECTORY) directory: TunnelDirectory,
    @Inject(LOGGER) logger: LoggerPort,
  ) {
    this.tunnels = new DialBackTunnels({
      directory,
      route: routeOf,
      admit: (request, hostId) =>
        admission.admit(
          {
            bearer: bearerIn(header(request, 'authorization')),
            trust: header(request, TRUST_HEADER),
          },
          hostId,
        ),
      refusals: {
        browser: 'Only hosts open a tunnel.',
        unadmitted:
          'Pool token is missing, rotated or unknown, no trust accepts this workload, or the host sent no heartbeat.',
        unknownStream: 'No connection waits for this stream.',
        replaced: 'Another tunnel of this host replaced this one.',
        stopping: 'The control plane stops.',
      },
      logger,
    });
  }

  onApplicationBootstrap(): void {
    this.tunnels.listen(this.adapters);
  }

  beforeApplicationShutdown(): Promise<void> {
    return this.tunnels.close();
  }

  open(hostId: string, sandboxId: string): Promise<Duplex | null> {
    return this.tunnels.open(hostId, { sandboxId });
  }

  openPort(
    hostId: string,
    sandboxId: string,
    port: number,
  ): Promise<Duplex | null> {
    return this.tunnels.open(hostId, { sandboxId, port });
  }

  async startServer(
    hostId: string,
    sandboxId: string,
    port: number,
  ): Promise<ServerStartAnswer | null> {
    const stream = await this.tunnels.open(hostId, {
      sandboxId,
      port,
      start: true,
    });

    return stream ? answerIn(await readAll(stream)) : null;
  }
}
