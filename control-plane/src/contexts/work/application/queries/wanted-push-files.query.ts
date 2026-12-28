import type { PushedRefDto } from '@work/application/dto/push-files.dto';

export class WantedPushFilesQuery {
  constructor(
    readonly runId: string,
    readonly runnerId: string,
    readonly repo: string,
    readonly updates: readonly PushedRefDto[],
  ) {}
}
