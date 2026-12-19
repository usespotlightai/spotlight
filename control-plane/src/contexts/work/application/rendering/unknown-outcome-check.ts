import { clockTime } from '@work/application/rendering/clock-time';

/** What a run hears when it calls a tool again before Spotlight can look up how the earlier call ended. */
export const unknownOutcomeCheck = (tool: string, at: Date): string =>
  `Spotlight did not learn how ${tool} ended and checks it at ${clockTime(at)}; call again then.`;
