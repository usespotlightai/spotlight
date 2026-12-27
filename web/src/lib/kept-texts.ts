import { createContext, useContext } from 'react';

import type { ReviewSpot } from '@/lib/review';

/** What a person has typed and not sent, by the place it is for, so it outlives the box it was typed in. */
export type KeptTexts = Map<string, string>;

export const KeptTextsContext = createContext<KeptTexts | null>(null);

export const useKeptTexts = (): KeptTexts | null =>
  useContext(KeptTextsContext);

export type CommentPlace =
  | ReviewSpot
  | { readonly path: string }
  | { readonly replyTo: string };

const placeOf = (on: CommentPlace): readonly unknown[] => {
  if ('replyTo' in on) {
    return ['reply', on.replyTo];
  }

  return 'line' in on ? ['line', on.path, on.side, on.line] : ['file', on.path];
};

export const commentText = (
  repository: string | null,
  on: CommentPlace,
): string => JSON.stringify([repository, ...placeOf(on)]);

export const answerText = (
  repository: string | null,
  question: string,
): string => JSON.stringify([repository, 'answer', question]);

export const disputeText = (decisionId: string, path: string): string =>
  JSON.stringify(['dispute', decisionId, path]);
