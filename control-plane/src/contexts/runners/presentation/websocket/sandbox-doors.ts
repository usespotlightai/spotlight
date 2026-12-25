import type { IncomingMessage } from 'node:http';

import {
  SESSION_READER,
  type SessionReaderPort,
} from '@identity/application/ports/session-reader.port';
import { Inject, Injectable } from '@nestjs/common';
import {
  type AccessQuestion,
  type AccessRecheck,
  AccessRechecks,
  type Refusal,
} from '@platform/access/access-rechecks';
import { stillSignedIn } from '@platform/http/person-of-request';
import {
  SANDBOX_VISITORS,
  type SandboxVisitorsPort,
} from '@runners/application/ports/sandbox-visitors.port';

export const CLOSED_FOR: Readonly<
  Record<Refusal, { readonly code: number; readonly reason: string }>
> = {
  'signed-out': {
    code: 4401,
    reason: 'Your session ended. Please sign in, and connect again.',
  },
  refused: {
    code: 4403,
    reason: 'You do not have access to this sandbox now.',
  },
  unanswered: {
    code: 4503,
    reason: 'Sorry, Spotlight could not check your access. Please try again.',
  },
};

// Who may have a socket into a sandbox: asked when it opens, and again for as long as it is open.
@Injectable()
export class SandboxDoors {
  constructor(
    @Inject(SANDBOX_VISITORS) private readonly visitors: SandboxVisitorsPort,
    @Inject(SESSION_READER) private readonly people: SessionReaderPort,
    private readonly rechecks: AccessRechecks,
  ) {}

  async opensTo(person: string, sandboxId: string): Promise<boolean> {
    return (
      (await this.rechecks.first([this.accessOf(person, sandboxId)])) === null
    );
  }

  access(person: string, sandboxId: string): AccessRecheck {
    return this.rechecks.whileOpen([this.accessOf(person, sandboxId)]);
  }

  session(request: IncomingMessage, person: string): AccessRecheck {
    return this.rechecks.whileOpen([
      stillSignedIn(request.headers, person, this.people),
    ]);
  }

  visit(
    request: IncomingMessage,
    person: string,
    sandboxId: string,
  ): AccessRecheck {
    return this.rechecks.whileOpen([
      stillSignedIn(request.headers, person, this.people),
      this.accessOf(person, sandboxId),
    ]);
  }

  private accessOf(person: string, sandboxId: string): AccessQuestion {
    return {
      key: `sandbox ${person} ${sandboxId}`,
      otherwise: 'refused',
      ask: () => this.visitors.mayOpen(person, sandboxId),
    };
  }
}
