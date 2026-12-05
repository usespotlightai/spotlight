import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

const LEASE_HOLDER_KINDS = ['run', 'editor', 'forward', 'archive'] as const;

export type LeaseHolderKind = (typeof LEASE_HOLDER_KINDS)[number];

export interface ForwardedPort {
  readonly person: string;
  readonly port: number;
}

const forwardedIn = (forwarded: ForwardedPort | null): ForwardedPort | null => {
  if (forwarded === null) {
    return null;
  }

  const person = forwarded.person.trim();
  const { port } = forwarded;

  if (person === '' || !Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new InconsistentStateError(
      'sandbox lease',
      `forwards port ${port} for a person that is blank or a port out of range`,
    );
  }

  return { person, port };
};

export class LeaseHolder {
  private constructor(
    readonly kind: LeaseHolderKind,
    readonly id: string,
    readonly forwarded: ForwardedPort | null,
  ) {}

  static run(runId: RunId): LeaseHolder {
    return new LeaseHolder('run', runId.value, null);
  }

  static archive(runId: RunId): LeaseHolder {
    return new LeaseHolder('archive', runId.value, null);
  }

  static editor(connection: string): LeaseHolder {
    return LeaseHolder.of('editor', connection);
  }

  static forward(connection: string, forwarded: ForwardedPort): LeaseHolder {
    return LeaseHolder.of('forward', connection, forwarded);
  }

  static of(
    kind: string,
    id: string,
    forwarded: ForwardedPort | null = null,
  ): LeaseHolder {
    const known = LEASE_HOLDER_KINDS.find((each) => each === kind);

    if (!known) {
      throw new InconsistentStateError(
        'sandbox lease',
        `has a holder of an unknown kind (${kind})`,
      );
    }

    if (id.trim().length === 0) {
      throw new InconsistentStateError('sandbox lease', 'has no holder');
    }

    const checked = forwardedIn(forwarded);

    if ((known === 'forward') !== (checked !== null)) {
      throw new InconsistentStateError(
        'sandbox lease',
        'has a forward with no person and port, or a person and port on a holder that is not a forward',
      );
    }

    return new LeaseHolder(known, id, checked);
  }

  get isRun(): boolean {
    return this.kind === 'run';
  }

  get isEditor(): boolean {
    return this.kind === 'editor';
  }

  get isForward(): boolean {
    return this.kind === 'forward';
  }

  get isAttached(): boolean {
    return this.isEditor || this.isForward;
  }

  get isArchive(): boolean {
    return this.kind === 'archive';
  }

  forwards(person: string, port: number): boolean {
    return (
      this.forwarded !== null &&
      this.forwarded.person === person &&
      this.forwarded.port === port
    );
  }

  equals(other: LeaseHolder): boolean {
    return (
      this.kind === other.kind &&
      this.id === other.id &&
      this.forwarded?.person === other.forwarded?.person &&
      this.forwarded?.port === other.forwarded?.port
    );
  }
}
