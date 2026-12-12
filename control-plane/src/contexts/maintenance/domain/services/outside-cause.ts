export const OUTSIDE_CAUSES = [
  'base-moved',
  'infrastructure-stop',
  'retry',
  'retracted',
] as const;

// Why a correction is no mistake of the run it corrects: the base branch's later work touched what the run pushed, the person answered a run that stopped for a reason outside its station, the person only asked it to try again, or the team took it back as no fault of the agent's.
export type OutsideCause = (typeof OUTSIDE_CAUSES)[number];

// What commit order says of a head pushed to the task's branch: the files it changed from the base commit it was built on, those the base changed after that commit, by the send-back, and those it changed after the run started, when that is a later commit.
export interface PushOnBase {
  readonly head: string;
  readonly changed: readonly string[];
  readonly baseChangedSince: readonly string[];
  readonly baseChangedSinceStart: readonly string[] | null;
}

// A send-back of a head the reviewed run pushed, once the base's work after the commit the head was built on touched a file the head changed: a conflict it names came from those merges, which a replay from the run's own base never meets (R11-P3-18). Work the base took while the run was still going counts too, but not work it held when the run started: a run that kept to an older commit, as one continuing its branch, could have taken that.
export const outsideCauseOf = (
  pushed: readonly string[],
  pushes: readonly PushOnBase[],
): OutsideCause | null =>
  pushes.some(
    (each) =>
      pushed.includes(each.head) &&
      each.baseChangedSince.some(
        (file) =>
          each.changed.includes(file) &&
          (each.baseChangedSinceStart?.includes(file) ?? true),
      ),
  )
    ? 'base-moved'
    : null;

// Why the run a person answered stopped, as Runs says: in its own work, or for a reason outside it.
export type AnsweredStop =
  | 'work'
  | 'refused'
  | 'setup'
  | 'infrastructure'
  | 'cancelled';

// The stops no change to the station's config prevents, such as a usage limit, a fetch that failed, or a lost runner.
const STOPS_OUTSIDE: ReadonlySet<AnsweredStop> = new Set([
  'setup',
  'infrastructure',
]);

// A person's answer to such a stop says nothing about the station's work, as "The limit has reset; try again." does not.
export const outsideCauseOfAnswer = (
  stop: AnsweredStop | null,
): OutsideCause | null =>
  stop !== null && STOPS_OUTSIDE.has(stop) ? 'infrastructure-stop' : null;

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
