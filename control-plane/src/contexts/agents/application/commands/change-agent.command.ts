import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';

/** What is left out stays as it is. */
export interface WrittenAgentChanges {
  readonly name?: string | undefined;
  readonly role?: string | undefined;
  readonly avatar?:
    | { readonly shape: string; readonly color: string }
    | undefined;
  readonly prompt?: string | undefined;
  readonly harness?: string | undefined;
  readonly model?: string | null | undefined;
  readonly effort?: string | null | undefined;
  readonly tools?: readonly string[] | undefined;
  readonly lines?: readonly string[] | undefined;
  readonly monthlyCeiling?: number | undefined;
}

export class ChangeAgentCommand {
  constructor(
    readonly agentId: string,
    readonly actor: Actor,
    readonly changes: WrittenAgentChanges,
  ) {}
}
