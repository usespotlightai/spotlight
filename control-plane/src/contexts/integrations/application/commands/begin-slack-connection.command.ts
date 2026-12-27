export class BeginSlackConnectionCommand {
  constructor(
    readonly slug: string,
    readonly viewerId: string,
  ) {}
}
