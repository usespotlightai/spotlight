import type { PageRequest } from '@work/application/dto/page.dto';

export class ListChatsQuery {
  constructor(
    readonly teamId: string,
    readonly viewerId: string,
    readonly page: PageRequest,
    readonly search: string | null = null,
    readonly agentId: string | null = null,
  ) {}
}

export class ListThreadsQuery {
  constructor(
    readonly teamId: string,
    readonly agentId: string,
    readonly viewerId: string,
    readonly page: PageRequest,
  ) {}
}

export class ReadMainChatQuery {
  constructor(
    readonly teamId: string,
    readonly agentId: string,
    readonly viewerId: string,
  ) {}
}

export class ReadChatQuery {
  constructor(
    readonly teamId: string,
    readonly chatId: string,
    readonly viewerId: string,
  ) {}
}

export class ListChatJournalRunsQuery {
  constructor(
    readonly teamId: string,
    readonly chatId: string,
    readonly viewerId: string,
  ) {}
}

export class ReadChatJournalQuery {
  constructor(
    readonly teamId: string,
    readonly chatId: string,
    readonly runId: string,
    readonly viewerId: string,
  ) {}
}
