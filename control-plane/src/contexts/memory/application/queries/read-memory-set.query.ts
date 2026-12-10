import type { Principal } from '@shared-kernel/domain/value-objects/principal.vo';

export class ReadMemorySetQuery {
  constructor(
    readonly setId: string,
    readonly principal: Principal,
  ) {}
}
