import type { UsageSettling } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  counted,
  cut,
  plural,
} from '@maintenance/domain/services/usage-detectors/finding-text';
import {
  type FindingProse,
  station as stationPart,
  text,
  value,
} from '@maintenance/domain/value-objects/finding-prose';
import type {
  AnswerReading,
  AsksRead,
  StationAsk,
} from '@maintenance/domain/value-objects/station-ask';
import {
  DAY_MS,
  settlesAt,
  USAGE_DETECTOR_RULES,
} from '@maintenance/domain/value-objects/usage-detector';
import {
  MAX_FINDING_EXAMPLES,
  type UsageExample,
  UsageFinding,
} from '@maintenance/domain/value-objects/usage-finding.vo';
import type { UsageStation } from '@maintenance/domain/value-objects/usage-run';
import type { UsageSettlingProgress } from '@maintenance/domain/value-objects/usage-settling';

const DETECTOR = 'needless-ask';

const RULE = USAGE_DETECTOR_RULES[DETECTOR];

const NEEDLESS_ASKS_WITHIN_MS = 14 * DAY_MS;

const DAYS = Math.round(NEEDLESS_ASKS_WITHIN_MS / DAY_MS);

const MAX_QUOTED_ANSWER = 120;

export const ASKS_READ = { asks: 2_000 };

const PROPOSAL =
  'Pass the work on when it is done; ask a person only for what the run cannot find';

// An ask a person had to answer, though the answer only let the run go on and the run then passed its work on itself.
export interface NeedlessAsk {
  readonly ask: StationAsk;
  readonly answer: string;
}

// A go-ahead is short and opens with an approval; a longer answer, or one that hedges, likely carries an instruction.
const MAX_GO_AHEAD_WORDS = 15;

const APPROVALS: readonly string[] = [
  'yes',
  'yep',
  'yeah',
  'ok',
  'okay',
  'good',
  'great',
  'fine',
  'sure',
  'approved',
  'agreed',
  'lgtm',
  'perfect',
  'proceed',
  'go ahead',
  'looks good',
  'sounds good',
  'ship it',
  'thanks',
  'thank you',
  '👍',
  '✅',
];

const HEDGES = new Set([
  'but',
  'except',
  'instead',
  'unless',
  'however',
  'though',
  'although',
  'first',
  'before',
  'only',
]);

const wordsOf = (answer: string): string[] =>
  answer
    .toLowerCase()
    .split(/\s+/)
    .map((each) =>
      each.replace(
        /^[^\p{L}\p{N}\p{Extended_Pictographic}]+|(?<![^\p{L}\p{N}\p{Extended_Pictographic}])[^\p{L}\p{N}\p{Extended_Pictographic}]+$/gu,
        '',
      ),
    )
    .filter((each) => each.length > 0);

// The answer only lets the run go on: an approval with no instruction of its own. "Corrects nothing" is not enough, since an answer that asks for something new corrects nothing either.
const isGoAhead = (answer: string): boolean => {
  const words = wordsOf(answer);
  const opening = words.slice(0, 2).join(' ');

  return (
    words.length > 0 &&
    words.length <= MAX_GO_AHEAD_WORDS &&
    APPROVALS.some(
      (each) => opening === each || opening.startsWith(`${each} `),
    ) &&
    !words.some((each) => HEDGES.has(each))
  );
};

type AsksFindings =
  | { readonly kind: 'measured'; readonly findings: readonly UsageFinding[] }
  | { readonly kind: 'unmeasured' };

const answerKeyOf = (taskId: string, position: number): string =>
  `${taskId}:${position}`;

// The run passed the work on itself: as done, or to a station further along its line.
const passesOnward = (ask: StationAsk): boolean => {
  const followUp = ask.next?.followUp;

  if (followUp?.kind !== 'passed') {
    return false;
  }

  const { move } = followUp;

  return (
    move === null ||
    (move.byRun &&
      move.toPosition !== null &&
      move.toPosition > ask.stationPosition)
  );
};

// The answer adds nothing when maintenance's classification finds it corrects nothing and it is a go-ahead; the run then does what it asked to do when the same run passes the work onward.
const needlessOf = (
  ask: StationAsk,
  answers: ReadonlyMap<string, AnswerReading>,
): NeedlessAsk | null => {
  const answer =
    ask.answer === null
      ? undefined
      : answers.get(answerKeyOf(ask.taskId.value, ask.answer.position));

  return answer !== undefined &&
    answer.text !== null &&
    !answer.corrects &&
    isGoAhead(answer.text) &&
    ask.next?.runId?.equals(ask.runId) === true &&
    passesOnward(ask)
    ? { ask, answer: answer.text }
    : null;
};

// One per run: the last ask a run made before it passed the work on.
export const needlessAsksOf = (
  asks: readonly StationAsk[],
  answers: readonly AnswerReading[],
): NeedlessAsk[] => {
  const readings = new Map(
    answers.map((each) => [
      answerKeyOf(each.taskId.value, each.position),
      each,
    ]),
  );
  const runs = new Map<string, NeedlessAsk>();

  for (const ask of asks) {
    const needless = needlessOf(ask, readings);

    if (needless) {
      runs.set(ask.runId.value, needless);
    }
  }

  return [...runs.values()].sort(
    (a, b) =>
      a.ask.askedAt.getTime() - b.ask.askedAt.getTime() ||
      a.ask.runId.value.localeCompare(b.ask.runId.value),
  );
};

const tasksOf = (asks: readonly NeedlessAsk[]): number =>
  new Set(asks.map((each) => each.ask.taskId.value)).size;

const meetsTheRule = (asks: readonly NeedlessAsk[]): boolean =>
  asks.length >= RULE.evidence.runs && tasksOf(asks) >= RULE.evidence.tasks;

const timesOf = (asks: readonly NeedlessAsk[]): string =>
  `${counted(asks.length, 'time', 'times')} on ${counted(tasksOf(asks), 'task', 'tasks')}`;

const exampleOf = (each: NeedlessAsk): UsageExample => ({
  runId: each.ask.runId,
  taskId: each.ask.taskId,
  beganAt: each.ask.askedAt,
  note: `A person answered “${cut(each.answer.replace(/\s+/g, ' ').trim(), MAX_QUOTED_ANSWER)}”, then it passed the work on`,
  output: null,
  steps: [],
});

const examplesOf = (asks: readonly NeedlessAsk[]): UsageExample[] => {
  const seen = new Set<string>();

  return [...asks]
    .reverse()
    .filter((each) => {
      const first = !seen.has(each.ask.taskId.value);

      seen.add(each.ask.taskId.value);
      return first;
    })
    .slice(0, MAX_FINDING_EXAMPLES)
    .map(exampleOf);
};

const proseOf = (input: {
  station: UsageStation;
  asks: readonly NeedlessAsk[];
  when: string;
}): FindingProse => {
  const { station, asks } = input;
  const tasks = tasksOf(asks);
  const suggested = asks.filter((each) => each.ask.suggestsDone).length;

  return {
    headline: `${station.name} asks a person to approve what it then does on its own`,
    paragraphs: [
      [
        stationPart(station),
        text(' asked a person '),
        value(asks.length),
        text(` ${plural(asks.length, 'time', 'times')} on `),
        value(tasks),
        text(
          ` ${plural(tasks, 'task', 'tasks')} ${input.when}, then passed the work on after an answer that changed nothing. The limit is `,
        ),
        value(RULE.evidence.tasks),
        text(` ${plural(RULE.evidence.tasks, 'task', 'tasks')}.`),
      ],
      ...(suggested > 0
        ? [
            [
              value(suggested),
              text(
                ` of ${counted(asks.length, 'ask', 'asks')} already suggested the task was done.`,
              ),
            ],
          ]
        : []),
    ],
    share: null,
    proposal: [text(`${PROPOSAL}.`)],
    examplesLead: 'Asks a person only let go on',
  };
};

const findingOf = (input: {
  station: UsageStation;
  asks: readonly NeedlessAsk[];
  afterFix: boolean;
}): UsageFinding => {
  const { station, asks } = input;
  const [first] = asks;
  const last = asks[asks.length - 1];
  const tasks = tasksOf(asks);
  const when = input.afterFix ? 'since the fix' : `in ${DAYS} days`;
  const suggested = asks.filter((each) => each.ask.suggestsDone).length;

  return UsageFinding.found({
    detector: DETECTOR,
    stationId: station.id,
    subject: null,
    summary: `${station.name} asks a person to approve what it then does on its own: ${timesOf(asks)} ${when}`,
    proposal: PROPOSAL,
    measure: {
      value: tasks,
      threshold: RULE.evidence.tasks,
      unit: 'tasks',
      currency: null,
    },
    runs: asks.length,
    tasks,
    from: first.ask.askedAt,
    to: last.ask.askedAt,
    agentFingerprint: null,
    facts: [
      { label: 'Needless asks', value: `${timesOf(asks)} ${when}` },
      {
        label: 'Suggested done',
        value: `${suggested} of ${asks.length}`,
      },
    ],
    prose: proseOf({ station, asks, when }),
    examples: examplesOf(asks),
    namedTasks: [],
  });
};

const recentOf = (asks: readonly NeedlessAsk[], now: Date): NeedlessAsk[] => {
  const since = now.getTime() - NEEDLESS_ASKS_WITHIN_MS;

  return asks.filter(
    (each) =>
      each.ask.askedAt.getTime() >= since &&
      each.ask.askedAt.getTime() <= now.getTime(),
  );
};

const afterFixOf = (
  asks: readonly NeedlessAsk[],
  fixingSince: Date,
): NeedlessAsk[] => {
  const bound = settlesAt(RULE.settle, fixingSince).getTime();

  return asks.filter(
    (each) =>
      each.ask.askedAt.getTime() > fixingSince.getTime() &&
      each.ask.askedAt.getTime() <= bound,
  );
};

export const asksReadSince = (now: Date, fixingSince: readonly Date[]): Date =>
  new Date(
    Math.min(
      now.getTime() - NEEDLESS_ASKS_WITHIN_MS,
      ...fixingSince.map((each) => each.getTime()),
    ),
  );

// The answers whose readings the read's asks need: the person's note right after each ask.
export const answersToRead = (
  read: AsksRead,
): { readonly taskId: StationAsk['taskId']; readonly position: number }[] =>
  read.kind === 'cut'
    ? []
    : read.asks.flatMap((each) =>
        each.answer === null
          ? []
          : [{ taskId: each.taskId, position: each.answer.position }],
      );

export const needlessAskFindings = (input: {
  station: UsageStation;
  read: AsksRead;
  answers: readonly AnswerReading[];
  now: Date;
}): AsksFindings => {
  if (input.read.kind === 'cut') {
    return { kind: 'unmeasured' };
  }

  const recent = recentOf(
    needlessAsksOf(input.read.asks, input.answers),
    input.now,
  );

  return {
    kind: 'measured',
    findings: meetsTheRule(recent)
      ? [findingOf({ station: input.station, asks: recent, afterFix: false })]
      : [],
  };
};

export const needlessAskSettling = (input: {
  station: UsageStation;
  read: AsksRead;
  answers: readonly AnswerReading[];
  progress: UsageSettlingProgress;
  fixingSince: Date;
  now: Date;
}): UsageSettling => {
  const over =
    input.now.getTime() >= settlesAt(RULE.settle, input.fixingSince).getTime();

  if (input.read.kind === 'cut') {
    return over
      ? { kind: 'incomparable' }
      : { kind: 'waiting', progress: input.progress };
  }

  const counted = afterFixOf(
    needlessAsksOf(input.read.asks, input.answers),
    input.fixingSince,
  );

  if (meetsTheRule(counted)) {
    return {
      kind: 'over',
      finding: findingOf({
        station: input.station,
        asks: counted,
        afterFix: true,
      }),
    };
  }

  if (over) {
    return { kind: 'under' };
  }

  return {
    kind: 'waiting',
    progress: {
      runs: counted.length,
      tasks: tasksOf(counted),
      waitingFor: 'window-end',
    },
  };
};
