import { InvalidKeptServerError } from '@runners/domain/exceptions/invalid-kept-server.error';
import {
  ListeningPort,
  type ListeningPortFacts,
} from '@runners/domain/value-objects/listening-port.vo';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';

const MAX_SERVER_LABEL = 60;

const labelOf = (raw: string | null | undefined): string | null => {
  const label = raw?.trim() ?? '';

  if (Array.from(label).length > MAX_SERVER_LABEL) {
    throw new InvalidKeptServerError(
      'label',
      `is longer than ${MAX_SERVER_LABEL} characters`,
    );
  }

  return label === '' ? null : label;
};

interface KeptServerFacts extends ListeningPortFacts {
  readonly label?: string | null;
  readonly sandboxId: string;
}

export class KeptServer {
  private constructor(
    readonly server: ListeningPort,
    readonly label: string | null,
    readonly sandboxId: SandboxId,
  ) {}

  static of(
    input: KeptServerFacts & { readonly commandDigest?: string | null },
  ): KeptServer {
    return new KeptServer(
      ListeningPort.of(input),
      labelOf(input.label),
      SandboxId.of(input.sandboxId),
    );
  }

  static reported(
    input: KeptServerFacts,
    sha256: (text: string) => string,
  ): KeptServer {
    return new KeptServer(
      ListeningPort.reported(input, sha256),
      labelOf(input.label),
      SandboxId.of(input.sandboxId),
    );
  }

  get port(): number {
    return this.server.port;
  }

  runsSameCommandAs(other: KeptServer): boolean {
    return this.runs(other.server);
  }

  runs(listening: ListeningPort): boolean {
    return (
      this.server.port === listening.port &&
      this.server.cwd === listening.cwd &&
      this.server.command.equals(listening.command)
    );
  }

  // A sandbox that took over a server whose command was too long to keep reports it with no command.
  withCommandOf(earlier: KeptServer | null): KeptServer {
    return earlier !== null &&
      this.server.command.unknown &&
      earlier.server.command.digest !== null &&
      this.port === earlier.port &&
      this.server.process === earlier.server.process &&
      this.server.cwd === earlier.server.cwd
      ? new KeptServer(
          this.server.startedWith(earlier.server.command),
          this.label,
          this.sandboxId,
        )
      : this;
  }

  labelled(label: string | null): KeptServer {
    return new KeptServer(this.server, label, this.sandboxId);
  }

  keptIn(sandboxId: SandboxId): boolean {
    return this.sandboxId.equals(sandboxId);
  }

  equals(other: KeptServer): boolean {
    return (
      this.label === other.label &&
      this.sandboxId.equals(other.sandboxId) &&
      this.server.equals(other.server)
    );
  }
}
