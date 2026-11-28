import type { Principal } from '@shared-kernel/domain/value-objects/principal.vo';

export class ReadConfigChangeOutcomesQuery {
  constructor(
    readonly teamId: string,
    readonly principal: Principal,
    readonly period: string,
  ) {}
}
