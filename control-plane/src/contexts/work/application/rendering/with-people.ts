import { questionIn } from '@work/application/services/question-key';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';

export const WithPeople = {
  /** What an agent hears that took too long to answer. It names tasks by their id only: a title can hold text from anybody. */
  told(causes: readonly { readonly key?: string }[]): ChatMessageBody {
    const tasks = causes.flatMap(
      ({ key }) => questionIn(key)?.task.value ?? [],
    );

    return ChatMessageBody.cut(
      [
        `Spotlight ended your work on the question of ${tasks.length > 1 ? 'these tasks' : 'this task'}, because it took too long: ${tasks.join(', ')}.`,
        'What is still open there is with people now, so don’t answer it unless somebody tags you there. If you know something that helps them, use answer-task with --how pass-on.',
      ].join('\n\n'),
    );
  },
};
