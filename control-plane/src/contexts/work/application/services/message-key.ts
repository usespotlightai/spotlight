// The key under which a message with an id from its sender is taken only once.
export const messageKey = (sentBy: string, messageId: string): string =>
  `message:${sentBy}:${messageId}`;
