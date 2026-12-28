import type { HookRefusal } from '@integrations/domain/services/hook-refusals';
import type { DefinitionDocument } from '@integrations/domain/value-objects/definition-document.vo';
import type { Hook } from '@integrations/domain/value-objects/hook.vo';
import type { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';

export const HOOK_COMPILER = Symbol('HOOK_COMPILER');

export interface SigningSecretInput {
  readonly secret: string | null;
  readonly version: number;
}

export type ParsedHookDefinition =
  | {
      readonly ok: true;
      readonly hook: Hook;
      readonly document: DefinitionDocument;
      readonly secret: SigningSecretInput | null;
      /** What a stored hook stays as it is with, but none is saved with. */
      readonly refusedOnSaving: readonly HookRefusal[];
    }
  | { readonly ok: false; readonly problems: readonly ConfigurationProblem[] };

export interface HookCompilerPort {
  compile(raw: unknown): ParsedHookDefinition;
}
