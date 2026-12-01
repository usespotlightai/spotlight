export interface FiledTaskEdit {
  readonly title: string | null;
  readonly description: string | null;
  readonly stationId: string | null;
}

export class FilePatternCommand {
  constructor(
    readonly teamId: string,
    readonly patternId: string,
    readonly viewerId: string,
    readonly task: FiledTaskEdit = {
      title: null,
      description: null,
      stationId: null,
    },
  ) {}
}
