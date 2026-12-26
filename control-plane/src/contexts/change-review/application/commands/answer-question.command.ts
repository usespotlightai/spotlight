export class AnswerQuestionCommand {
  constructor(
    readonly teamId: string,
    readonly stackId: string,
    readonly questionId: string,
    readonly viewerId: string,
    readonly reply: string | null,
    // The question as the person read it; null from a client that does not say.
    readonly asked: string | null,
  ) {}
}
