import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { Branch } from '@work/domain/value-objects/branch.vo';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';
import type { ChatRefusal } from '@work/domain/value-objects/chat-refusal';
import type { PushedFrom } from '@work/domain/value-objects/pushed-from';
import type { RefUpdate } from '@work/domain/value-objects/ref-update.vo';

export const ChatPush = {
  refusal(input: {
    chat: ChatId;
    update: RefUpdate;
    defaultBranch: Branch;
    owner: Task | null;
    repository: Repository;
    // Then it only goes on with a pull request that its chat opened.
    followsTextFromOutside: boolean;
    onlyLooksBack: boolean;
    // It looks after one task, and changes nothing itself.
    onlyAnswers: boolean;
    // Where the commit that it replaces was pushed.
    replacedFrom: PushedFrom | null;
  }): ChatRefusal | null {
    const { chat, update, defaultBranch, owner } = input;
    const target = update.target;

    if (target.kind !== 'branch') {
      return target;
    }

    const { branch } = target;

    if (branch.equals(defaultBranch)) {
      return { kind: 'push-to-default-branch', branch };
    }

    if (input.onlyAnswers) {
      return { kind: 'push-while-answering', branch };
    }

    const held = owner?.heldFor(chat) ?? false;

    if (
      input.followsTextFromOutside &&
      !(held && owner?.pullRequestIn(input.repository))
    ) {
      return { kind: 'push-after-text-from-outside', branch };
    }

    if (input.onlyLooksBack) {
      return { kind: 'push-while-looking-back', branch };
    }

    if (owner && !held) {
      return owner.wasHeldFor(chat)
        ? { kind: 'branch-of-released-task', branch, completed: owner.finished }
        : { kind: 'branch-of-another-task', branch };
    }

    // This chat can still have the branch as it was before that commit.
    return update.replaced && input.replacedFrom === 'another-chat'
      ? { kind: 'push-replaces-commits-of-another-chat', branch }
      : null;
  },
};
