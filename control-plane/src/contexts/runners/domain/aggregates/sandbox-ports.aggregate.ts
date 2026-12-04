import { SandboxPortsChanged } from '@runners/domain/events/sandbox-ports-changed.event';
import { InvalidListeningPortError } from '@runners/domain/exceptions/invalid-listening-port.error';
import type { ListeningPort } from '@runners/domain/value-objects/listening-port.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const MAX_PORTS = 64;

interface State {
  readonly sandboxId: SandboxId;
  readonly workspaceId: WorkspaceId;
  readonly ports: readonly ListeningPort[];
  readonly version: number;
}

const ordered = (ports: readonly ListeningPort[]): readonly ListeningPort[] => {
  if (ports.length > MAX_PORTS) {
    throw new InvalidListeningPortError(
      'list',
      `names more than ${MAX_PORTS} ports`,
    );
  }

  const sorted = [...ports].sort((a, b) => a.port - b.port);

  if (sorted.some((each, at) => at > 0 && sorted[at - 1]?.port === each.port)) {
    throw new InvalidListeningPortError('list', 'names a port twice');
  }

  return sorted;
};

const same = (
  a: readonly ListeningPort[],
  b: readonly ListeningPort[],
): boolean =>
  a.length === b.length &&
  a.every((each, at) => {
    const other = b[at];
    return other !== undefined && each.equals(other);
  });

export class SandboxPorts extends EventRecorder {
  private constructor(private state: State) {
    super();
  }

  static firstReport(input: {
    sandboxId: SandboxId;
    workspaceId: WorkspaceId;
    ports: readonly ListeningPort[];
  }): SandboxPorts {
    const reported = new SandboxPorts({
      sandboxId: input.sandboxId,
      workspaceId: input.workspaceId,
      ports: ordered(input.ports),
      version: 0,
    });

    if (reported.state.ports.length > 0) {
      reported.changed();
    }

    return reported;
  }

  static rehydrate(state: State): SandboxPorts {
    if (!Number.isInteger(state.version) || state.version < 0) {
      throw new InconsistentStateError(
        'sandbox ports',
        `have an impossible version (${state.version})`,
      );
    }

    try {
      return new SandboxPorts({ ...state, ports: ordered(state.ports) });
    } catch (error) {
      if (error instanceof InvalidListeningPortError) {
        throw new InconsistentStateError('sandbox ports', error.message);
      }
      throw error;
    }
  }

  changesWith(ports: readonly ListeningPort[]): boolean {
    return !same(this.state.ports, ordered(ports));
  }

  report(ports: readonly ListeningPort[]): void {
    const next = ordered(ports);

    if (same(this.state.ports, next)) {
      return;
    }

    this.state = { ...this.state, ports: next };
    this.changed();
  }

  private changed(): void {
    this.record(
      new SandboxPortsChanged(this.state.sandboxId, this.state.workspaceId),
    );
  }

  get sandboxId(): SandboxId {
    return this.state.sandboxId;
  }

  get workspaceId(): WorkspaceId {
    return this.state.workspaceId;
  }

  get ports(): readonly ListeningPort[] {
    return this.state.ports;
  }

  listensOn(port: number): boolean {
    return this.state.ports.some((each) => each.port === port);
  }

  get version(): number {
    return this.state.version;
  }
}
