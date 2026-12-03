import type { Principal } from '@shared-kernel/domain/value-objects/principal.vo';

export class ReadCanaryQuery {
  constructor(
    readonly teamId: string,
    readonly canaryId: string,
    readonly principal: Principal,
  ) {}
}
