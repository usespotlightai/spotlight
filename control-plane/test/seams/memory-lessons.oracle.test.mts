// What an agent proposes to the team from the answers of a person, and what a person decides on it.
//
//   first: new; first: new            // → one proposal, as the agent only tried again
//   first: new; first: other          // → no, an answer teaches once
//   first: new; second: new           // → no, the team already has the same proposal
//   first: alike                      // → no, the agent must say how it goes with what the team remembers
//   first: replaces the old one       // → the new memory, and to forget the old one
//   first: forgets the old one; second: replaces the old one
//                                     // → no, but the agent can say that the new one stands beside it
import { LearnHandler } from '@memory/application/commands/handlers/learn.handler';
import {
  LearnCommand,
  type MemoryLesson,
} from '@memory/application/commands/learn.command';
import type { MemoryRelevancePort } from '@memory/application/ports/memory-relevance.port';
import type { StandingMemoriesPort } from '@memory/application/ports/standing-memories.port';
import type { LeasedRun, WorkPort } from '@memory/application/ports/work.port';
import { AlikeMemories } from '@memory/application/services/alike-memories.service';
import { RunnerMemoryLoader } from '@memory/application/services/runner-memory-loader.service';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import type { StandingMemory } from '@memory/domain/value-objects/standing-memory.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';
import { HOST_WORKSPACE } from './memory-host';
import {
  BEGUN,
  PERSON,
  storedProposals,
  TASK,
  TEAM,
} from './memory-proposals-in-memory';

const ANSWERS = ['first', 'second'] as const;
const WAYS = [
  'new',
  'other',
  'alike',
  'beside the old one',
  'replaces the old one',
  'forgets the old one',
] as const;
const DECISIONS = ['a person accepts all', 'a person dismisses all'] as const;

type Answer = (typeof ANSWERS)[number];
type Way = (typeof WAYS)[number];
type Step =
  | { readonly answer: Answer; readonly way: Way }
  | { readonly decision: (typeof DECISIONS)[number] };

const STEPS: readonly Step[] = [
  ...ANSWERS.flatMap((answer) => WAYS.map((way) => ({ answer, way }))),
  ...DECISIONS.map((decision) => ({ decision })),
];

const NOTE: Readonly<Record<Answer, number>> = { first: 1, second: 3 };

// The team remembers that staging deploys on Tuesday.
const OLD = 'staging-deploys';
const BODY = {
  new: 'Invoices round down.',
  other: 'Partners raise limits by email.',
  now: 'Staging deploys on Monday.',
} as const;

const REFUSED = {
  'taught before': 'already proposed from this answer',
  alike: 'already remembers something alike',
  'proposed before': 'already proposed to the team',
  'being forgotten': 'already decides on whether to forget',
} as const;

type Outcome = 'proposed' | keyof typeof REFUSED;

// ---- What should hold ----

type Stage = 'proposed' | 'accepted' | 'closed';

interface Kept {
  readonly answer: Answer;
  readonly way: Way;
  readonly stage: Stage;
}

interface Told {
  readonly outcomes: readonly Outcome[];
  readonly kept: readonly Kept[];
}

// What each way asks the team to remember and to forget. Beside and replacing say the same new thing.
const SAYS: Readonly<Record<Way, readonly string[]>> = {
  new: [BODY.new],
  other: [BODY.other],
  alike: [BODY.now],
  'beside the old one': [BODY.now],
  'replaces the old one': [BODY.now, `forget ${OLD}`],
  'forgets the old one': [`forget ${OLD}`],
};

const outcomeOf = (
  kept: readonly Kept[],
  answer: Answer,
  way: Way,
): Outcome => {
  const mine = kept.find((each) => each.answer === answer);

  if (mine) {
    return mine.stage === 'proposed' &&
      SAYS[mine.way].join() === SAYS[way].join()
      ? 'proposed'
      : 'taught before';
  }

  if (way === 'alike') {
    return 'alike';
  }

  const waiting = kept
    .filter((each) => each.stage !== 'closed')
    .flatMap((each) => SAYS[each.way]);
  const [first, ...rest] = SAYS[way];

  if (waiting.includes(first)) {
    return 'proposed before';
  }

  return rest.some((said) => waiting.includes(said))
    ? 'being forgotten'
    : 'proposed';
};

const after = (told: Told, step: Step): Told => {
  if ('decision' in step) {
    const stage: Stage =
      step.decision === 'a person accepts all' ? 'accepted' : 'closed';

    return {
      ...told,
      kept: told.kept.map((each) =>
        each.stage === 'proposed' ? { ...each, stage } : each,
      ),
    };
  }

  const outcome = outcomeOf(told.kept, step.answer, step.way);
  const known = told.kept.some(({ answer }) => answer === step.answer);

  return {
    outcomes: [...told.outcomes, outcome],
    kept:
      outcome === 'proposed' && !known
        ? [...told.kept, { ...step, stage: 'proposed' }]
        : told.kept,
  };
};

const owed = (
  steps: readonly Step[],
): { outcomes: readonly Outcome[]; proposals: readonly string[] } => {
  const { outcomes, kept } = steps.reduce(after, { outcomes: [], kept: [] });

  return {
    outcomes,
    proposals: kept
      .flatMap(({ answer, way, stage }) =>
        SAYS[way].map((said) => `${NOTE[answer]}: ${said} (${stage})`),
      )
      .sort(),
  };
};

// ---- What the code does ----

const RUN = RunId.of('run_chat');

const CONTEXT = {
  teamId: TEAM,
  lineId: LineId.of('line_1'),
  stationId: StationId.of('station_1'),
  repositories: [],
};

const STANDING = partial<StandingMemory>({
  key: MemoryKey.parse(OLD),
  body: MemoryBody.of('Staging deploys on Tuesday.'),
  scope: MemoryScope.of({ teamId: TEAM }),
  standsNow: true,
  isTeams: () => true,
});

const lessonOf = (way: Way): MemoryLesson =>
  way === 'forgets the old one'
    ? { kind: 'forget', key: OLD, because: 'It is wrong.' }
    : {
        kind: 'remember',
        body: way === 'new' || way === 'other' ? BODY[way] : BODY.now,
        // The one that it replaces is for the whole team.
        scope: way === 'replaces the old one' ? null : 'team',
        paths: [],
        replaces: way === 'replaces the old one' ? OLD : null,
        beside: way === 'beside the old one' ? [OLD] : [],
      };

const SMALL_WORDS = new Set(['on', 'by', 'in']);

const learning = () => {
  const stored = storedProposals(null);
  const standing = partial<StandingMemoriesPort>({
    ofTeam: async () => [STANDING],
    withKeys: async (_team, keys) =>
      keys.some((each) => each.equals(STANDING.key)) ? [STANDING] : [],
  });
  const work = partial<WorkPort>({
    leasedBy: async () =>
      partial<LeasedRun>({
        id: RUN,
        taskId: null,
        asOf: null,
        isolated: false,
        trial: false,
      }),
    taughtTo: async (_run, answer) => ({
      kind: 'taught',
      taskId: TASK,
      workspaceId: HOST_WORKSPACE,
      note: Number(answer),
      runContext: partial(CONTEXT),
    }),
  });
  let next = 0;
  const handler = new LearnHandler(
    new RunnerMemoryLoader(work),
    work,
    stored.repository,
    standing,
    new AlikeMemories(
      standing,
      stored.repository,
      partial<MemoryRelevancePort>({
        wordsOf: async (texts) =>
          texts.map(
            (text) =>
              new Set(
                text
                  .toLowerCase()
                  .split(/\W+/)
                  .filter((each) => each !== '' && !SMALL_WORDS.has(each)),
              ),
          ),
      }),
    ),
    { inTransaction: (work) => work() },
    { generate: () => `id_${next++}` },
    { now: () => BEGUN, sleep: async () => {} },
  );

  return { stored, handler };
};

const reasonOf = (error: unknown): string => {
  const said = String(error);

  return (
    Object.entries(REFUSED).find(([, words]) => said.includes(words))?.[0] ??
    said
  );
};

const lived = async (steps: readonly Step[]) => {
  const { stored, handler } = learning();
  const outcomes: string[] = [];

  for (const step of steps) {
    if ('decision' in step) {
      await stored.changed((set) =>
        set.proposals
          .filter((each) => each.undecided)
          .reduce((next, { id }) => {
            const decision = { runId: RUN, id, by: PERSON, at: BEGUN };

            return step.decision === 'a person accepts all'
              ? next.accept(decision)
              : next.reject(decision);
          }, set),
      );
    } else {
      outcomes.push(
        await handler
          .execute(
            new LearnCommand(
              RUN.value,
              'runner_1',
              String(NOTE[step.answer]),
              lessonOf(step.way),
            ),
          )
          .then(() => 'proposed', reasonOf),
      );
    }
  }

  return {
    outcomes,
    proposals: (stored.now?.proposals ?? [])
      .map(
        ({ provenance, forgets, body, state }) =>
          `${provenance.notes.join()}: ${forgets ? `forget ${forgets.key.value}` : body.value} (${state})`,
      )
      .sort(),
  };
};

const ONCE = 'each answer leads to one proposal, or to none';
const KEEPS = 'the team keeps what was proposed and decided';

oracleProperty({
  id: 'memory-lessons',
  law: {
    statement:
      'An answer of a person leads to at most one lesson, also after the team dismissed it. A lesson that is like a memory of the team says whether it replaces that memory or stands beside it, and nothing is proposed twice at the same time.',
    authority:
      "MemoryProposalSet.learn: 'An answer teaches once, so nobody has to decide on it again.' AlikeMemoriesError: 'Else name each one: as replaced when it is now wrong or incomplete, or as beside the new memory when both are true.' The plan for agents of a line: 'After a person answers an escalated question or corrects an answer, the agent proposes a memory if the answer holds beyond the task.'",
    limits:
      'One task and one run at a time: two tasks that propose the same at the same moment are not kept apart, and a pattern of corrections can cite an answer again. One memory that stands all the time, and words that are compared without their base forms. Postgres finds those in the database tests. Pull requests are not here.',
  },
  owns: [
    'src/contexts/memory/application/commands/handlers/learn.handler.ts#LearnHandler.execute',
    'src/contexts/memory/domain/aggregates/memory-proposal-set.aggregate.ts#MemoryProposalSet.learn',
    'src/contexts/memory/application/services/alike-memories.service.ts#AlikeMemories.assertNotProposed',
    'src/contexts/memory/application/services/alike-memories.service.ts#AlikeMemories.assertNamesAlike',
    'src/contexts/memory/domain/services/lesson-novelty.ts#LessonNovelty.assertNamesAlike',
    'src/contexts/memory/domain/services/lesson-novelty.ts#LessonNovelty.assertNotProposed',
  ],
  histories: sequences(STEPS, 3),
  label: (steps) =>
    steps
      .map((step) =>
        'decision' in step ? step.decision : `${step.answer}: ${step.way}`,
      )
      .join('; ') || 'nothing happens',
  resolve: (steps: readonly Step[]) => steps,
  model: owed,
  driver: noting(async (steps: readonly Step[], observe) => {
    const { outcomes, proposals } = await lived(steps);

    observe('outcomes', outcomes);
    observe('proposals', proposals);
  }),
  check: (_steps, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'outcomes',
      ONCE,
      seen(observations, 'outcomes'),
      expected.outcomes,
    ) ??
    differs(
      'proposals',
      KEEPS,
      seen(observations, 'proposals'),
      expected.proposals,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'an answer is refused',
      law: ONCE,
      history: { enumerated: 0 },
      corrupt: saying('outcomes', ['alike']),
    },
    {
      name: 'a proposal is lost',
      law: KEEPS,
      history: { enumerated: 0 },
      corrupt: saying('proposals', ['1: nothing (proposed)']),
    },
  ],
});
