import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import type { InboxLinksPort } from '@integrations/application/ports/inbox-links.port';
import type { SaysOnce } from '@integrations/application/services/says-once.service';
import { startOf } from '@shared-kernel/domain/cut';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// GitHub takes 65,536 characters, of which the name and the link need some.
const LONGEST = 65_000;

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
    private readonly once: SaysOnce,
  ) {}

  async on(page: string, said: SaidByAgent): Promise<void> {
    const [, repository, number] = PAGE.exec(page) ?? [];

    if (!nonEmpty(repository) || !nonEmpty(number) || !said.body.trim()) {
      return;
    }

    const link = nonEmpty(said.chatId)
      ? await this.links.chat(said.workspaceId, said.teamId, said.chatId)
      : null;

    const text = [
      said.agent ? `**${said.agent.name}**` : null,
      said.body.length > LONGEST
        ? `${startOf(said.body, LONGEST)}…`
        : said.body,
      nonEmpty(link) ? `[Open in Spotlight](${link})` : null,
    ]
      .filter(Boolean)
      .join('\n\n');

    await this.once.say({ place: page, body: said.body }, said.chatId, () =>
      // The same call takes a comment on an issue.
      this.comments.comment(
        {
          workspaceId: said.workspaceId,
          repository: Repository.of(repository),
          number: Number(number),
        },
        text,
      ),
    );
  }
}
