import type { Duplex } from 'node:stream';

export const SANDBOX_TUNNELS = Symbol('SANDBOX_TUNNELS');

export interface ServerStartAnswer {
  readonly started: boolean;
  readonly running: boolean;
  readonly error: string | null;
}

export interface SandboxTunnelsPort {
  open(hostId: string, sandboxId: string): Promise<Duplex | null>;

  openPort(
    hostId: string,
    sandboxId: string,
    port: number,
  ): Promise<Duplex | null>;

  startServer(
    hostId: string,
    sandboxId: string,
    port: number,
  ): Promise<ServerStartAnswer | null>;
}
