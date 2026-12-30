import type { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import type { BranchPushRefusal } from '@work/domain/value-objects/branch-push-refusal';
import type { Branch } from '@work/domain/value-objects/branch.vo';

export type ChatRefusal =
  | {
      readonly kind: 'not-connected';
      readonly providedBy: string;
    }
  | { readonly kind: 'woken-from-outside'; readonly tool: Tool }
  | { readonly kind: 'only-looks-back'; readonly tool: Tool }
  // Text from outside led the agent to propose the task that its thread is for.
  | { readonly kind: 'only-answers'; readonly tool: Tool }
  | { readonly kind: 'answers-one-task'; readonly task: TaskId }
  // The thread is for a question that the task no longer asks. It asks a newer one.
  | { readonly kind: 'asks-something-newer'; readonly task: TaskId }
  // Another person approved another call of the tool, which goes first.
  | { readonly kind: 'another-approval-first'; readonly tool: Tool }
  // Several people wrote to the run, or it started by itself.
  | {
      readonly kind: 'acts-for-nobody';
      readonly because: 'several-people' | 'started-by-itself';
    }
  | BranchPushRefusal
  | { readonly kind: 'push-to-default-branch'; readonly branch: Branch }
  | { readonly kind: 'push-after-text-from-outside'; readonly branch: Branch }
  | { readonly kind: 'push-while-looking-back'; readonly branch: Branch }
  | { readonly kind: 'push-while-answering'; readonly branch: Branch }
  | { readonly kind: 'branch-of-another-task'; readonly branch: Branch }
  // The main chat and the threads that stand in for it share branches, but each has its own copy of them.
  | {
      readonly kind: 'push-replaces-commits-of-another-chat';
      readonly branch: Branch;
    }
  // The agent works in two chats at once, and the other run has the branch. Whether this run can plan to come back.
  | {
      readonly kind: 'branch-of-another-run';
      readonly branch: Branch;
      readonly mayPlan: boolean;
    }
  | {
      readonly kind: 'base-differs-from-task';
      readonly branch: Branch;
      readonly base: Branch | null;
    }
  | {
      readonly kind: 'branch-of-released-task';
      readonly branch: Branch;
      readonly completed: boolean;
    }
  | {
      readonly kind: 'branch-off-the-line';
      readonly branch: Branch;
      readonly line: LineName;
      readonly repository: Repository;
    };
