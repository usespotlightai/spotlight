import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { Branch } from '@work/domain/value-objects/branch.vo';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';
import type { ChatRefusal } from '@work/domain/value-objects/chat-refusal';
import type { PushedFrom } from '@work/domain/value-objects/pushed-from';
import type { RefUpdate } from '@work/domain/value-objects/ref-update.vo';
import type { UnattendedLimit } from '@work/domain/value-objects/unattended-limit';

// Each limit stops a push, so a new one has to say how.
const REFUSED = {
  'woken-from-outside': 'push-after-text-from-outside',
  'only-looks-back': 'push-while-looking-back',
  'only-answers': 'push-while-answering',
} as const satisfies Record<UnattendedLimit, ChatRefusal['kind']>;

export const ChatPush = {
  refusal(input: {
    chat: ChatId;
    update: RefUpdate;
    defaultBranch: Branch;
    owner: Task | null;
    repository: Repository;
    limit: UnattendedLimit | null;
    // Also while text from outside limits it, which `limit` then says instead.
    onlyLooksBack: boolean;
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

    const held = owner?.heldFor(chat) ?? false;
    const goesOn = held && Boolean(owner?.pullRequestIn(input.repository));
    const refused = input.limit && REFUSED[input.limit];

    // After text from outside it still goes on with a pull request that its chat opened.
    if (refused && !(input.limit === 'woken-from-outside' && goesOn)) {
      return { kind: refused, branch };
    }

    if (input.onlyLooksBack) {
      return { kind: REFUSED['only-looks-back'], branch };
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
