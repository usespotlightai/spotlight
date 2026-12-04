import type { Duplex } from 'node:stream';

import type { EditorConnectionDto } from '@runners/application/dto/sandbox-editor.dto';
import type {
  Attachment,
  AttachedSandbox,
  AttachedSandboxesPort,
} from '@runners/application/ports/attached-sandboxes.port';
import type { EditorSessionsPort } from '@runners/application/ports/editor-sessions.port';
import type { SandboxTunnelsPort } from '@runners/application/ports/sandbox-tunnels.port';
import { SandboxDrainedError } from '@runners/domain/exceptions/sandbox-drained.error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const ATTEMPTS = 3;

const editor = (holder: string): Attachment => ({ kind: 'editor', holder });

export class SandboxEditors implements EditorSessionsPort {
  constructor(
    private readonly sandboxes: AttachedSandboxesPort,
    private readonly tunnels: SandboxTunnelsPort,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
  ) {}

  async hold(workspaceId: string, key: string): Promise<EditorConnectionDto> {
    const holder = this.ids.generate();

    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      const at = this.clock.now();
      const opened = await this.sandboxes.open(workspaceId, key, at);

      if (await this.sandboxes.holdAttached(opened.id, editor(holder), at)) {
        return { sandboxId: opened.id, holder };
      }
    }

    throw new SandboxDrainedError(key);
  }

  isHeld(workspaceId: string, key: string): Promise<boolean> {
    return this.sandboxes.heldByAnEditor(workspaceId, key, this.clock.now());
  }

  admits(connection: EditorConnectionDto): Promise<boolean> {
    return this.sandboxes.heldBy(
      connection.sandboxId,
      editor(connection.holder),
      this.clock.now(),
    );
  }

  renew(connection: EditorConnectionDto): Promise<AttachedSandbox | null> {
    return this.sandboxes.renewAttached(
      connection.sandboxId,
      editor(connection.holder),
      this.clock.now(),
    );
  }

  reattach(connection: EditorConnectionDto): Promise<AttachedSandbox | null> {
    return this.sandboxes.holdAttached(
      connection.sandboxId,
      editor(connection.holder),
      this.clock.now(),
    );
  }

  release(connection: EditorConnectionDto): Promise<void> {
    return this.sandboxes.releaseAttached(
      connection.sandboxId,
      editor(connection.holder),
      this.clock.now(),
    );
  }

  stateOf(connection: EditorConnectionDto): Promise<AttachedSandbox | null> {
    return this.sandboxes.stateOf(connection.sandboxId);
  }

  renewEvery(): number {
    return this.sandboxes.renewEvery();
  }

  async stream(connection: EditorConnectionDto): Promise<Duplex | null> {
    const hostId = await this.sandboxes.readyOn(connection.sandboxId);

    return nonEmpty(hostId)
      ? this.tunnels.open(hostId, connection.sandboxId)
      : null;
  }
}
