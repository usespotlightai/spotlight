// A person takes a correction back as no fault of the agent's, or undoes that.
export class RetractCorrectionCommand {
  constructor(
    readonly teamId: string,
    readonly correctionId: string,
    readonly viewerId: string,
    readonly retracted: boolean,
  ) {}
}
