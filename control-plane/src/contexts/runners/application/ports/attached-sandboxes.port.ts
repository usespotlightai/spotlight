import type { OpenedSandbox } from '@runners/application/ports/sandboxes.port';

export const ATTACHED_SANDBOXES = Symbol('ATTACHED_SANDBOXES');

export interface AttachedSandbox {
  readonly open: boolean;
  readonly ready: boolean;
}

export type Attachment =
  | { readonly kind: 'editor'; readonly holder: string }
  | {
      readonly kind: 'forward';
      readonly holder: string;
      readonly person: string;
      readonly port: number;
    };

export interface AttachedSandboxesPort {
  open(workspaceId: string, key: string, at: Date): Promise<OpenedSandbox>;

  holdAttached(
    sandboxId: string,
    attachment: Attachment,
    at: Date,
  ): Promise<AttachedSandbox | null>;

  renewAttached(
    sandboxId: string,
    attachment: Attachment,
    at: Date,
  ): Promise<AttachedSandbox | null>;

  heldBy(sandboxId: string, attachment: Attachment, at: Date): Promise<boolean>;

  heldByAnEditor(workspaceId: string, key: string, at: Date): Promise<boolean>;

  releaseAttached(
    sandboxId: string,
    attachment: Attachment,
    at: Date,
  ): Promise<void>;

  stateOf(sandboxId: string): Promise<AttachedSandbox | null>;

  readyOn(sandboxId: string): Promise<string | null>;

  renewEvery(): number;
}
