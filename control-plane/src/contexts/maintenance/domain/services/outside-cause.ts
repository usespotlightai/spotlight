import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';

export const OUTSIDE_CAUSES = [
  'base-moved',
  'infrastructure-stop',
  'retry',
  'retracted',
] as const;

// Why a correction is no mistake of the run it corrects: the base branch's later work touched what the run pushed, the person answered a run that stopped for a reason outside its station, the person only asked it to try again, or the team took it back as no fault of the agent's.
export type OutsideCause = (typeof OUTSIDE_CAUSES)[number];

// What GitHub says of a head pushed to the task's branch: whether the base took work under it after the push, by the send-back.
export interface PushOnBase {
  readonly head: string;
  readonly baseMoved: boolean;
}

// What GitHub answered of the heads in one repository: what commit order says of them; unknown when its activity does not reach their pushes; refused when it refuses Spotlight the repository; gone when it no longer has the pull request or commit.
export type RepositoryPushes =
  | {
      readonly kind: 'read';
      readonly repository: Repository;
      readonly pushes: readonly PushOnBase[];
    }
  | {
      readonly kind: 'unknown' | 'refused' | 'gone';
      readonly repository: Repository;
    };

// The repositories GitHub let Spotlight read, also where its activity did not reach the pushes, and those it refused.
export interface RepositoriesAnswered {
  readonly read: readonly Repository[];
  readonly refused: readonly Repository[];
}

export const NONE_ANSWERED: RepositoriesAnswered = { read: [], refused: [] };

// What commit order said of a send-back: its cause, or none, once read; unknown when GitHub's activity does not reach the run's pushes; unpermitted when GitHub refuses Spotlight a repository of it.
export type CauseRead = (
  | { readonly kind: 'read'; readonly cause: OutsideCause | null }
  | { readonly kind: 'unknown' }
  | { readonly kind: 'unpermitted' }
) & { readonly repositories: RepositoriesAnswered };

// A send-back of a head the reviewed run pushed, once the base took work under that head after its push: a conflict it names came from those merges, which a replay from the run's own base never meets (R11-P3-18). GitHub answers whether the base moved under the head.
export const outsideCauseOf = (
  pushed: readonly string[],
  pushes: readonly PushOnBase[],
): OutsideCause | null =>
  pushes.some((each) => pushed.includes(each.head) && each.baseMoved)
    ? 'base-moved'
    : null;

const repositoriesOf = (
  answers: readonly RepositoryPushes[],
  kinds: readonly RepositoryPushes['kind'][],
): readonly Repository[] =>
  answers.flatMap((each) =>
    kinds.includes(each.kind) ? [each.repository] : [],
  );

// What the answers of every repository say together of a send-back of these heads. One GitHub refuses, or whose activity does not reach the pushes, may answer later, so the cause waits for it. One that no longer has the pull request or commit never will: the others decide without it, and the send-back stays the run's when none of them says that the base moved.
export const causeReadOf = (
  heads: readonly string[],
  answers: readonly RepositoryPushes[],
): CauseRead => {
  const repositories: RepositoriesAnswered = {
    read: repositoriesOf(answers, ['read', 'unknown']),
    refused: repositoriesOf(answers, ['refused']),
  };

  if (repositories.refused.length > 0) {
    return { kind: 'unpermitted', repositories };
  }

  if (answers.some((each) => each.kind === 'unknown')) {
    return { kind: 'unknown', repositories };
  }

  return {
    kind: 'read',
    cause: outsideCauseOf(
      heads,
      answers.flatMap((each) => (each.kind === 'read' ? each.pushes : [])),
    ),
    repositories,
  };
};

// Why a run stopped, as Runs says: in its own work, or for a reason outside it.
export type AnsweredStop =
  | 'work'
  | 'refused'
  | 'setup'
  | 'infrastructure'
  | 'cancelled';

// The stops no change to the station's config prevents, so they never count against the station.
export const STOPS_OUTSIDE = [
  'refused',
  'setup',
  'infrastructure',
  'cancelled',
] as const satisfies readonly AnsweredStop[];

export type StopOutside = (typeof STOPS_OUTSIDE)[number];

const isOutside = (stop: AnsweredStop): stop is StopOutside =>
  (STOPS_OUTSIDE as readonly AnsweredStop[]).includes(stop);

// Why a run stopped outside its station, or null when it stopped in its own work or did not stop.
export const stopOutsideOf = (stop: AnsweredStop | null): StopOutside | null =>
  stop !== null && isOutside(stop) ? stop : null;

// A person's answer to such a stop says nothing about the station's work, as "The limit has reset; try again." does not.
export const outsideCauseOfAnswer = (
  stop: AnsweredStop | null,
): OutsideCause | null =>
  stopOutsideOf(stop) === null ? null : 'infrastructure-stop';

// The parts of a message that only asks a run to go again: "The limit has reset; try again."
const LEAD = String.raw`(?:(?:ok|okay|now|so|please|go ahead and|you can)\s+)*`;
const TAIL = String.raw`(?:\s+(?:now|please))*`;
const sentence = (body: string): RegExp =>
  new RegExp(`^${LEAD}(?:${body})${TAIL}$`);

// "Try again", "run it once more", "retry", "re-run".
const RETRY = sentence(
  String.raw`(?:try|run|go|do it|start)(?: it| that)? (?:once more|again)|re-?(?:try|run|start)(?: it| that)?`,
);
// "The usage limit has been reset", "limit's back".
const LIMIT_GONE = sentence(
  String.raw`(?:the |your |my |our )?(?:usage |rate |session |api |5-hour |five-hour |weekly |daily )?(?:limits?|quota)(?: has| have| is|'s)?(?: now)?(?: been)? (?:reset|cleared|lifted|over|back)`,
);
// "Continue" is a retry only beside one of the above: alone, it may ask for the next part of the work.
const GO_ON = sentence('continue|resume|carry on');

// Words around a retry that say nothing either.
const FILLER = /^(?:ok|okay|thanks|thank you)$/;

const sentencesOf = (text: string): readonly string[] =>
  text
    .toLowerCase()
    .replaceAll('\u2019', "'")
    .split(/[.;:!?,\n]+/)
    .map((each) =>
      each
        .replaceAll(/[^a-z0-9' -]+/g, ' ')
        .replaceAll(/\s+/g, ' ')
        .trim(),
    )
    .filter((each) => each.length > 0);

// A person's words that say nothing of the work, only that the run should go again: never a correction of it.
export const isRetryOnly = (text: string | null): boolean => {
  const sentences = sentencesOf(text ?? '').filter(
    (each) => !FILLER.test(each),
  );

  const asksAgain = (each: string): boolean =>
    RETRY.test(each) || LIMIT_GONE.test(each);

  return (
    sentences.some(asksAgain) &&
    sentences.every((each) => asksAgain(each) || GO_ON.test(each))
  );
};

// Why a person's message on a task is no correction of its run: it answers a stop outside the station, or it only asks the run to try again.
export const outsideCauseOfMessage = (
  text: string | null,
  answered: AnsweredStop | null,
): OutsideCause | null =>
  outsideCauseOfAnswer(answered) ?? (isRetryOnly(text) ? 'retry' : null);

// Whether the cause explains the whole correction. An answer to a stop, or a bare retry, does. A send-back after the base moved may also name real findings beside the conflict, so it is still grouped, and counts against its run only for those.
export const explainsAll = (cause: OutsideCause): boolean =>
  cause !== 'base-moved';
