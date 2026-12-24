import { KeptServersChanged } from '@runners/domain/events/kept-servers-changed.event';
import { InvalidKeptServerError } from '@runners/domain/exceptions/invalid-kept-server.error';
import type { KeptServer } from '@runners/domain/value-objects/kept-server.vo';
import type { ListeningPort } from '@runners/domain/value-objects/listening-port.vo';
import type { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const MAX_KEPT_SERVERS = 16;

interface State {
  readonly workspaceId: WorkspaceId;
  readonly key: SandboxKey;
  readonly servers: readonly KeptServer[];
  readonly version: number;
}

const merged = (
  latest: readonly KeptServer[],
  before: readonly KeptServer[],
): readonly KeptServer[] => {
  const earlier = new Map(before.map((each) => [each.port, each]));
  const seen = new Set<number>();
  const kept: KeptServer[] = [];

  for (const each of [...latest, ...before]) {
    if (seen.has(each.port)) {
      continue;
    }
    seen.add(each.port);
    const was = earlier.get(each.port);
    kept.push(
      each.label === null && was?.runsSameCommandAs(each)
        ? each.labelled(was.label)
        : each,
    );
  }

  return kept.slice(0, MAX_KEPT_SERVERS);
};

const same = (a: readonly KeptServer[], b: readonly KeptServer[]): boolean =>
  a.length === b.length && a.every((each, at) => each.equals(b[at]));

export class KeptServers extends EventRecorder {
  private constructor(private state: State) {
    super();
  }

  static first(input: {
    workspaceId: WorkspaceId;
    key: SandboxKey;
    servers: readonly KeptServer[];
  }): KeptServers {
    const kept = new KeptServers({
      workspaceId: input.workspaceId,
      key: input.key,
      servers: merged(input.servers, []),
      version: 0,
    });

    if (kept.state.servers.length > 0) {
      kept.changed();
    }

    return kept;
  }

  static rehydrate(state: State): KeptServers {
    if (!Number.isInteger(state.version) || state.version < 0) {
      throw new InconsistentStateError(
        'kept servers',
        `have an impossible version (${state.version})`,
      );
    }

    if (
      state.servers.length > MAX_KEPT_SERVERS ||
      new Set(state.servers.map((each) => each.port)).size !==
        state.servers.length
    ) {
      throw new InconsistentStateError(
        'kept servers',
        `name a port twice or more than ${MAX_KEPT_SERVERS} servers`,
      );
    }

    return new KeptServers(state);
  }

  keep(sandboxId: SandboxId, servers: readonly KeptServer[]): boolean {
    if (servers.length > MAX_KEPT_SERVERS) {
      throw new InvalidKeptServerError(
        'list',
        `names more than ${MAX_KEPT_SERVERS} servers`,
      );
    }

    if (servers.some((each) => !each.keptIn(sandboxId))) {
      throw new InvalidKeptServerError(
        'list',
        'names a server that another sandbox kept',
      );
    }

    const next = merged(
      servers,
      this.state.servers.filter((each) => each.keptIn(sandboxId)),
    );

    if (same(this.state.servers, next)) {
      return false;
    }

    this.state = { ...this.state, servers: next };
    this.changed();
    return true;
  }

  private changed(): void {
    this.record(new KeptServersChanged(this.state.workspaceId, this.state.key));
  }

  forget(): void {
    this.changed();
  }

  isKeptIn(sandboxId: SandboxId): boolean {
    return this.state.servers.every((each) => each.keptIn(sandboxId));
  }

  serverOn(port: number): KeptServer | null {
    return this.state.servers.find((each) => each.port === port) ?? null;
  }

  labelOf(listening: ListeningPort): string | null {
    const kept = this.serverOn(listening.port);

    return kept?.runs(listening) === true ? kept.label : null;
  }

  get workspaceId(): WorkspaceId {
    return this.state.workspaceId;
  }

  get key(): SandboxKey {
    return this.state.key;
  }

  get servers(): readonly KeptServer[] {
    return this.state.servers;
  }

  get version(): number {
    return this.state.version;
  }
}
