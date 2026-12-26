import type { AccessRecheck } from '@platform/access/access-rechecks';
import type {
  ForwardSessionsPort,
  ForwardTicket,
} from '@runners/application/ports/forward-sessions.port';
import type { ForwardStream } from '@runners/presentation/websocket/forward-stream';
import { CLOSED_FOR } from '@runners/presentation/websocket/sandbox-doors';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

const FORWARD_ENDED = 4410;

const ENDED =
  'The forward ended, or the sandbox stopped. Please forward the server again.';

export class ForwardLease {
  private readonly streams = new Set<ForwardStream>();
  private readonly renewing: NodeJS.Timeout;
  private ended = false;

  constructor(
    private readonly forward: ForwardTicket,
    private readonly forwards: ForwardSessionsPort,
    private readonly access: AccessRecheck,
    private readonly logger: LoggerPort,
    private readonly emptied: () => void,
  ) {
    this.renewing = setInterval(() => void this.renew(), forwards.renewEvery());
    void this.renew();
  }

  get streamCount(): number {
    return this.streams.size;
  }

  add(stream: ForwardStream): void {
    if (this.ended) {
      stream.close(FORWARD_ENDED, ENDED);
      return;
    }

    this.streams.add(stream);
  }

  remove(stream: ForwardStream): void {
    this.streams.delete(stream);

    if (this.streams.size === 0) {
      this.end();
    }
  }

  close(code: number, reason: string): void {
    this.end();
    for (const stream of this.streams) {
      stream.close(code, reason);
    }
  }

  private hasEnded(): boolean {
    return this.ended;
  }

  private end(): void {
    if (this.ended) {
      return;
    }

    this.ended = true;
    clearInterval(this.renewing);
    this.emptied();
  }

  private async mayStay(): Promise<boolean> {
    const refusal = await this.access.refusal();

    if (!refusal) {
      await Promise.all(
        Array.from(this.streams, (stream) => stream.checkSession()),
      );
      return !this.ended;
    }

    const { code, reason } = CLOSED_FOR[refusal];
    this.close(code, reason);

    if (refusal === 'refused') {
      await this.forwards.release(this.forward);
    }

    return false;
  }

  private async renew(): Promise<void> {
    try {
      if (this.ended || !(await this.mayStay())) {
        return;
      }

      const renewed = await this.forwards.renew(this.forward);

      if (this.hasEnded() || (!renewed && !this.access.confirmed)) {
        return;
      }

      // The lease runs out during a longer outage, while the connection stays.
      const sandbox = renewed ?? (await this.forwards.reattach(this.forward));

      if (!sandbox?.open) {
        this.close(FORWARD_ENDED, ENDED);
      }
    } catch (error) {
      this.logger.warn(
        { sandboxId: this.forward.sandboxId, error },
        'Could not renew a forward lease',
      );
    }
  }
}
