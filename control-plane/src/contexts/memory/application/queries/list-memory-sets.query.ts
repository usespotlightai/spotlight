import type { Principal } from '@shared-kernel/domain/value-objects/principal.vo';

export class ListMemorySetsQuery {
  constructor(
    readonly workspaceId: string,
    readonly principal: Principal,
  ) {}
}
