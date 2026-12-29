import type { PushFilesDto } from '@work/application/dto/push-files.dto';

export class TellPushFilesCommand {
  constructor(
    readonly runId: string,
    readonly runnerId: string,
    readonly repo: string,
    readonly pushes: readonly PushFilesDto[],
  ) {}
}
