export class ReadChangeStackQuery {
  constructor(
    readonly teamId: string,
    readonly stackId: string,
    readonly viewerId: string,
  ) {}
}
