import { InvalidKeptServerError } from '@runners/domain/exceptions/invalid-kept-server.error';
import { ListeningPort } from '@runners/domain/value-objects/listening-port.vo';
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

export class KeptServer {
  private constructor(
    readonly server: ListeningPort,
    readonly label: string | null,
    readonly sandboxId: SandboxId,
  ) {}

  static of(input: {
    port: number;
    address: string;
    process: string;
    command: readonly string[];
    cwd: string;
    label?: string | null;
    sandboxId: string;
  }): KeptServer {
    return new KeptServer(
      ListeningPort.of(input),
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
      this.server.command.length === listening.command.length &&
      this.server.command.every((each, at) => each === listening.command[at])
    );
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
