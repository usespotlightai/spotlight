import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const NOTICES = Symbol('NOTICES');

const NOTICE_FORMS = [
  'ended',
  'advice',
  'pattern',
  'asked',
  'name-agent',
] as const;

export type NoticeFormName = (typeof NOTICE_FORMS)[number];

export interface NoticeContent {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly addressee: UserId | null;
  readonly form: NoticeFormName;
  readonly subject: string;
  readonly link: string;
  readonly linkLabel: string;
  readonly externalLink: {
    readonly url: string;
    readonly label: string;
  } | null;
  readonly headline: string;
  readonly points: readonly string[];
}

// With autoResolve, Spotlight resolves the notice once its cause ends, and no person resolves or reopens it.
// Without it, a person resolves the notice; one given a cameBackAt is also resolved by Spotlight once its cause ends.
// CameBackAt: when its cause came back, for a notice shown again each time it does. A stored notice whose cause ended before then is raised again with this wording. One still open takes this wording, and nobody is told again. Null keeps a stored notice as it is.
export type NoticeResolving =
  | { readonly autoResolve: false; readonly cameBackAt?: Date | null }
  | { readonly autoResolve: true; readonly cameBackAt: Date | null };

export type NoticeOf = NoticeContent & NoticeResolving;

// A notice about the whole workspace, for its owners and admins: it has no team and no addressee.
export type WorkspaceNoticeOf = Omit<NoticeContent, 'teamId' | 'addressee'> &
  NoticeResolving;

export interface NoticesPort {
  create(notice: NoticeOf): Promise<void>;

  // EndedAt: when the cause of the notice ended, so that an end from before its cause came back leaves it open. Null when not known.
  resolve(notice: {
    readonly teamId: TeamId;
    // Whom it was for. Left out for one to the whole team.
    readonly addressee?: UserId | null;
    readonly form: NoticeFormName;
    readonly subject: string;
    readonly endedAt: Date | null;
  }): Promise<void>;

  // Resolves each open notice of the team whose subject is over, whoever it was for.
  resolveEach(notices: {
    readonly teamId: TeamId;
    readonly form: NoticeFormName;
    readonly over: (subject: string) => boolean;
  }): Promise<void>;

  allowsExternalLink(url: string): boolean;
}
