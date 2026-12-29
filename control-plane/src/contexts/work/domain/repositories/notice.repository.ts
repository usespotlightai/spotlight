import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { Notice } from '@work/domain/aggregates/notice.aggregate';
import type { NoticeForm } from '@work/domain/value-objects/notice-form';
import type { NoticeId } from '@work/domain/value-objects/notice-id.vo';
import type { NoticeSubject } from '@work/domain/value-objects/notice-subject.vo';

export const NOTICE_REPOSITORY = Symbol('NOTICE_REPOSITORY');

export interface NoticeRepository {
  // False when a notice on its subject is stored already; the caller's transaction can still go on.
  add(notice: Notice): Promise<boolean>;

  save(notice: Notice): Promise<void>;

  find(id: NoticeId): Promise<Notice | null>;

  // The notice of a team, or, with no team, the notice of the workspace about the whole workspace, on the subject.
  about(input: {
    readonly workspaceId: WorkspaceId | null;
    readonly teamId: TeamId | null;
    readonly addressee: UserId | null;
    readonly form: NoticeForm;
    readonly subject: NoticeSubject;
  }): Promise<Notice | null>;

  ofTeam(teamId: TeamId): Promise<Notice[]>;

  openOfTeam(teamId: TeamId, form: NoticeForm): Promise<readonly Notice[]>;

  // The notices about the whole workspace, which belong to no team.
  aboutWorkspace(workspaceId: WorkspaceId): Promise<Notice[]>;

  remove(notice: Notice): Promise<void>;
}
