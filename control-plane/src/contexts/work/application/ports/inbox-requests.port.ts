import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export const INBOX_REQUESTS = Symbol('INBOX_REQUESTS');

const INBOX_REQUEST_FORMS = ['memories', 'alert', 'task-proposals'] as const;

export type InboxRequestFormName = (typeof INBOX_REQUEST_FORMS)[number];

export interface InboxRequestOf {
  readonly taskId: TaskId;
  readonly form: InboxRequestFormName;
  readonly about: string;
}

export interface AskedInboxRequest extends InboxRequestOf {
  readonly asks: number;
  // When the newest of the questions was made.
  readonly newestAt: Date;
}

export interface InboxRequestsPort {
  create(inboxRequest: InboxRequestOf): Promise<void>;

  reopen(inboxRequest: InboxRequestOf): Promise<void>;

  askAgain(inboxRequest: AskedInboxRequest): Promise<void>;

  resolve(inboxRequest: InboxRequestOf): Promise<void>;

  settle(inboxRequest: InboxRequestOf): Promise<void>;

  idOf(inboxRequest: InboxRequestOf): Promise<string | null>;
}
