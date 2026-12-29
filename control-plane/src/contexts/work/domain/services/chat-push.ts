import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { Branch } from '@work/domain/value-objects/branch.vo';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';
import type { ChatRefusal } from '@work/domain/value-objects/chat-refusal';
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

    if (!owner || held) {
      return null;
    }

    return owner.wasHeldFor(chat)
      ? { kind: 'branch-of-released-task', branch, completed: owner.finished }
      : { kind: 'branch-of-another-task', branch };
  },
};
