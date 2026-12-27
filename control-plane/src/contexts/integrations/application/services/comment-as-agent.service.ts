import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import type { InboxLinksPort } from '@integrations/application/ports/inbox-links.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const PAGE = /^https?:\/\/[^/]+\/([^/]+\/[^/]+)\/(?:pull|issues)\/(\d+)$/;

interface SaidByAgent {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly agent: { readonly name: string } | null;
  readonly body: string;
  readonly chatId: string | null;
}

/** Writes what an agent says on the pull request or issue where somebody asked it. All agents write as the one GitHub App, so each says its name. */
export class CommentAsAgent {
  constructor(
    private readonly comments: Pick<PullRequestPort, 'comment'>,
    private readonly links: InboxLinksPort,
    private readonly log: LoggerPort,
  ) {}

  async on(page: string, said: SaidByAgent): Promise<void> {
    const [, repository, number] = PAGE.exec(page) ?? [];

    if (!nonEmpty(repository) || !nonEmpty(number) || !said.body.trim()) {
      return;
    }

    const link = nonEmpty(said.chatId)
      ? await this.links.chat(said.workspaceId, said.teamId, said.chatId)
      : null;

    try {
      // The same call takes a comment on an issue.
      await this.comments.comment(
        {
          workspaceId: said.workspaceId,
          repository: Repository.of(repository),
          number: Number(number),
        },
        [
          said.agent ? `**${said.agent.name}**` : null,
          said.body,
          nonEmpty(link) ? `[Open in Spotlight](${link})` : null,
        ]
          .filter(Boolean)
          .join('\n\n'),
      );
    } catch (error) {
      this.log.warn(
        { err: error, chat: said.chatId, page },
        'Could not write what an agent says on GitHub',
      );
    }
  }
}
