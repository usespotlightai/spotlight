export class StartServerCommand {
  constructor(
    readonly viewerId: string,
    readonly taskId: string,
    readonly port: number,
  ) {}
}
