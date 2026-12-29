import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { HappeningPayload } from '@work/domain/value-objects/happening-payload';

/** Whether anybody can have written what a happening says. A run that nobody asked for must not act on such text. */
export const OutsideText = {
  in(said: {
    readonly payload: Pick<
      HappeningPayload,
      'spotlightAuthored' | 'fromRepository'
    >;
    // A message, or files, whose names are told. Otherwise there is only the summary, which its integration declares.
    readonly saysSomething: boolean;
    // The member of the workspace who wrote it.
    readonly author: UserId | null;
  }): boolean {
    return (
      said.saysSomething &&
      said.author === null &&
      said.payload.spotlightAuthored !== true &&
      said.payload.fromRepository !== true
    );
  },
};
