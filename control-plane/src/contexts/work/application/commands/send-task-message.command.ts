export type TaskMessageSent =
  | { readonly kind: 'sent' }
  | { readonly kind: 'awaits-decision'; readonly runId: string };

export class SendTaskMessageCommand {
  constructor(
    readonly teamId: string,
    readonly taskId: string,
    readonly sentBy: string,
    readonly body: string,
    readonly attachments: readonly string[] = [],
    readonly coAuthors: readonly string[] = [],
    readonly draftGeneration: number | null = null,
    readonly messageId: string | null = null,
    readonly after: number | null = null,
    readonly seenAt: string | null = null,
    readonly corrects: boolean = false,
  ) {}
}
