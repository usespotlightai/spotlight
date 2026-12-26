import type { Duplex } from 'node:stream';

import type { SandboxForwardDto } from '@runners/application/dto/sandbox-forward.dto';
import type { AttachedSandbox } from '@runners/application/ports/attached-sandboxes.port';

export const FORWARD_SESSIONS = Symbol('FORWARD_SESSIONS');

export interface ForwardTicket extends SandboxForwardDto {
  readonly person: string;
}

export interface ForwardSessionsPort {
  admits(ticket: ForwardTicket): Promise<boolean>;

  renew(ticket: ForwardTicket): Promise<AttachedSandbox | null>;

  // Takes the lease anew after it ran out, while the sandbox is still open.
  reattach(ticket: ForwardTicket): Promise<AttachedSandbox | null>;

  release(ticket: ForwardTicket): Promise<void>;

  stream(ticket: ForwardTicket): Promise<Duplex | null>;

  renewEvery(): number;
}
