export class ForwardServerCommand {
  constructor(
    readonly viewerId: string,
    readonly taskId: string,
    readonly port: number,
  ) {}
}
