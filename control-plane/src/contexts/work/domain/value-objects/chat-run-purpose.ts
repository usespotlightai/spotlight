export const CHAT_RUN_PURPOSES = [
  'answering',
  'waking',
  'summarizing',
] as const;

// Why a chat has a run: people wrote, the agent woke up by itself, or its session is about to be renewed.
export type ChatRunPurpose = (typeof CHAT_RUN_PURPOSES)[number];
