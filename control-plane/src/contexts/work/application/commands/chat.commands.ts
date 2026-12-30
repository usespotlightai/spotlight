import type {
  ApprovalDecision,
  ApprovalEdits,
} from '@work/domain/value-objects/approval.vo';

export class StartChatCommand {
  constructor(
    readonly teamId: string,
    readonly startedBy: string,
    readonly harness: string,
    readonly model: string | null,
    readonly effort: string | null,
    readonly repositories: readonly string[],
    readonly body: string,
    readonly attachments: readonly string[] = [],
    readonly traces: readonly string[] = [],
    readonly targetStation: string | null = null,
    readonly agentId: string | null = null,
    readonly timeZone: string | null = null,
  ) {}
}

// Starts a thread of an agent with its team that is about no message of its main chat.
export class StartThreadCommand {
  constructor(
    readonly teamId: string,
    readonly agentId: string,
    readonly by: string,
    readonly body: string,
    readonly attachments: readonly string[] = [],
    readonly timeZone: string | null = null,
  ) {}
}

// Starts the thread of a message in an agent's main chat, or writes in the one that is there.
export class ReplyInThreadCommand {
  constructor(
    readonly teamId: string,
    readonly agentId: string,
    readonly startedFrom: number,
    readonly by: string,
    readonly body: string,
    readonly attachments: readonly string[] = [],
    readonly timeZone: string | null = null,
    readonly messageId: string | null = null,
  ) {}
}

export class SendChatMessageCommand {
  constructor(
    readonly teamId: string,
    readonly chatId: string,
    readonly sentBy: string,
    readonly body: string,
    readonly attachments: readonly string[] = [],
    readonly traces: readonly string[] = [],
    readonly model?: string | null,
    readonly effort?: string | null,
    readonly messageId: string | null = null,
    readonly timeZone: string | null = null,
  ) {}
}

export class StopChatCommand {
  constructor(
    readonly teamId: string,
    readonly chatId: string,
    readonly stoppedBy: string,
  ) {}
}

export class AcceptProposalCommand {
  constructor(
    readonly teamId: string,
    readonly chatId: string,
    readonly position: number,
    readonly acceptedBy: string,
  ) {}
}

export class DismissProposalCommand {
  constructor(
    readonly teamId: string,
    readonly chatId: string,
    readonly position: number,
    readonly dismissedBy: string,
    readonly because: string | null = null,
  ) {}
}

export class RestoreProposalCommand {
  constructor(
    readonly teamId: string,
    readonly chatId: string,
    readonly position: number,
    readonly restoredBy: string,
  ) {}
}

export class DecideChatApprovalCommand {
  constructor(
    readonly teamId: string,
    readonly chatId: string,
    readonly position: number,
    readonly decidedBy: string,
    readonly decision: ApprovalDecision,
    readonly reason: string,
    readonly edits: ApprovalEdits | null,
  ) {}
}

export class ResolveChatCommand {
  constructor(
    readonly chatId: string,
    readonly slug: string,
    readonly resolvedBy: string,
  ) {}
}

export class ReopenChatCommand {
  constructor(
    readonly chatId: string,
    readonly slug: string,
    readonly reopenedBy: string,
  ) {}
}

export class MarkChatReadCommand {
  constructor(
    readonly chatId: string,
    readonly slug: string,
    readonly readBy: string,
  ) {}
}
