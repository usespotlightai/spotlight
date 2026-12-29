import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { Notice } from '@work/domain/aggregates/notice.aggregate';
import type { NoticeRepository } from '@work/domain/repositories/notice.repository';
import type { NoticeSubject } from '@work/domain/value-objects/notice-subject.vo';

export class InMemoryNotices implements NoticeRepository {
  readonly stored = new Map<string, Notice>();

  add = async (notice: Notice): Promise<boolean> => {
    if (await this.about(notice)) {
      return false;
    }

    this.stored.set(notice.id.value, notice);

    return true;
  };

  save = async (notice: Notice): Promise<void> => {
    this.stored.set(notice.id.value, notice);
  };

  find = async (id: { value: string }): Promise<Notice | null> =>
    this.stored.get(id.value) ?? null;

  about = async (input: {
    readonly workspaceId: WorkspaceId | null;
    readonly teamId: TeamId | null;
    readonly addressee: UserId | null;
    readonly form: string;
    readonly subject: NoticeSubject;
  }): Promise<Notice | null> =>
    [...this.stored.values()].find(
      (each) =>
        (each.teamId === null || input.teamId === null
          ? each.teamId === input.teamId
          : each.teamId.equals(input.teamId)) &&
        (input.workspaceId === null ||
          each.workspaceId.equals(input.workspaceId)) &&
        (each.addressee === null || input.addressee === null
          ? each.addressee === input.addressee
          : each.addressee.equals(input.addressee)) &&
        each.form === input.form &&
        each.subject.equals(input.subject),
    ) ?? null;

  aboutWorkspace = async (workspaceId: WorkspaceId): Promise<Notice[]> =>
    [...this.stored.values()].filter(
      (each) => each.teamId === null && each.workspaceId.equals(workspaceId),
    );

  ofTeam = async (teamId: TeamId): Promise<Notice[]> =>
    [...this.stored.values()].filter(
      (each) => each.teamId?.equals(teamId) ?? false,
    );

  openOfTeam = async (
    teamId: TeamId,
    form: string,
  ): Promise<readonly Notice[]> =>
    (await this.ofTeam(teamId)).filter(
      (each) => each.form === form && each.resolvedAt === null,
    );

  remove = async (notice: Notice): Promise<void> => {
    this.stored.delete(notice.id.value);
  };
}
