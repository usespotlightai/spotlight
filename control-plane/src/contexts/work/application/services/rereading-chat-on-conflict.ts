import { ChatVersionConflictError } from '@work/domain/exceptions/chat-version-conflict.error';

const MAX_ATTEMPTS = 5;

/** Does it again when something else changed the chat meanwhile. Each attempt reads the chat itself, and changes nothing outside before it saves. */
export const rereadingChatOnConflict = async <T>(
  work: () => Promise<T>,
): Promise<T> => {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      if (
        !(error instanceof ChatVersionConflictError) ||
        attempt >= MAX_ATTEMPTS
      ) {
        throw error;
      }
    }
  }
};
