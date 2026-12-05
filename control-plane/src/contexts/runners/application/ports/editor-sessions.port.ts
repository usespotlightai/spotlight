import type { Duplex } from 'node:stream';

import type { EditorConnectionDto } from '@runners/application/dto/sandbox-editor.dto';
import type { AttachedSandbox } from '@runners/application/ports/attached-sandboxes.port';
import type { EditorLeasesPort } from '@runners/application/ports/editor-leases.port';

export const EDITOR_SESSIONS = Symbol('EDITOR_SESSIONS');

export interface EditorSessionsPort extends EditorLeasesPort {
  admits(connection: EditorConnectionDto): Promise<boolean>;

  renew(connection: EditorConnectionDto): Promise<AttachedSandbox | null>;

  reattach(connection: EditorConnectionDto): Promise<AttachedSandbox | null>;

  release(connection: EditorConnectionDto): Promise<void>;

  stateOf(connection: EditorConnectionDto): Promise<AttachedSandbox | null>;

  stream(connection: EditorConnectionDto): Promise<Duplex | null>;

  renewEvery(): number;
}
