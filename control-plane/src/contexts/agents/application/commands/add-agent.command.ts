import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';

export class AddAgentCommand {
  constructor(
    readonly teamId: string,
    readonly actor: Actor,
    readonly name: string,
    readonly role: string,
    // Null for one that no teammate has.
    readonly avatar: { readonly shape: string; readonly color: string } | null,
  ) {}
}
