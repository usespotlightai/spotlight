import { cut } from '@shared-kernel/domain/cut';

const SHOWN_CAUSE = 600;

// Why the station config, not the code, causes a usage pattern: a sentence of the station prompt asks for it, or the agent of its maintenance task found the cause there.
export type ConfigCause =
  | { readonly kind: 'prompt'; readonly quote: string }
  | { readonly kind: 'hand-back'; readonly note: string };

export const sameConfigCause = (
  a: ConfigCause | null,
  b: ConfigCause | null,
): boolean => {
  if (a === null || b === null) {
    return a === b;
  }

  return a.kind === 'prompt'
    ? b.kind === 'prompt' && a.quote === b.quote
    : b.kind === 'hand-back' && a.note === b.note;
};

export const configCauseTextOf = (cause: ConfigCause): string =>
  cut(cause.kind === 'prompt' ? cause.quote : cause.note, SHOWN_CAUSE);

export const configCauseFactOf = (cause: ConfigCause): string =>
  cause.kind === 'prompt'
    ? `The station prompt asks for it: “${configCauseTextOf(cause)}”`
    : `The agent of its maintenance task found the cause in the station config: “${configCauseTextOf(cause)}”`;
