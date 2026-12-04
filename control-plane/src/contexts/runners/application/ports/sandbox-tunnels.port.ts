import type { Duplex } from 'node:stream';

export const SANDBOX_TUNNELS = Symbol('SANDBOX_TUNNELS');

export interface SandboxTunnelsPort {
  open(hostId: string, sandboxId: string): Promise<Duplex | null>;

  openPort(
    hostId: string,
    sandboxId: string,
    port: number,
  ): Promise<Duplex | null>;
}
