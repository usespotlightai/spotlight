// Whose verdict a replayed run gets, as the team's judge changes, is taken away and set again while it is judged.
//
//   the first judge is asked; another judge is set; Spotlight looks  // → no verdict: the judge changed
//   the judge is taken away; the first judge is set; it answers      // → the first judge's verdict
//   stored without a judge, asked for again; another judge is set    // → no verdict: its replay names the first judge
import {
  A_JUDGE,
  A_JUDGE_PROFILE,
  judgesReading,
} from '@replays/application/ports/judges.fake-spec';
import {
  FakeChangeJudge,
  FakePairJudge,
  InMemoryChangeJudgings,
  InMemorySideBySideJudgings,
} from '@replays/application/services/judgings.fake-spec';
import {
  QUIET,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import { RequestChangeJudging } from '@replays/application/services/request-change-judging.service';
import { RequestSideBySideJudging } from '@replays/application/services/request-side-by-side-judging.service';
import { WorkChangeJudgings } from '@replays/application/services/work-change-judgings.service';
import { WorkSideBySideJudgings } from '@replays/application/services/work-side-by-side-judgings.service';
import { ChangeJudging } from '@replays/domain/aggregates/change-judging.aggregate';
import type { SideBySideJudging } from '@replays/domain/aggregates/side-by-side-judging.aggregate';
import { ChangeJudged } from '@replays/domain/events/change-judged.event';
import { ChangeJudgingFailed } from '@replays/domain/events/change-judging-failed.event';
import { SideBySideJudged } from '@replays/domain/events/side-by-side-judged.event';
import { SideBySideJudgingFailed } from '@replays/domain/events/side-by-side-judging-failed.event';
import { NOW, STATION } from '@replays/domain/replays.fake-spec';
import { InMemoryJudgeRefusals } from '@replays/domain/repositories/judge-refusal.fake-spec';
import { acceptedOf } from '@replays/domain/value-objects/accepted-reference.fake-spec';
import type { ChangeJudgment } from '@replays/domain/value-objects/change-judgment';
import {
  type JudgingAttempt,
  ONE_CLAIM_MARK,
  OWN_WORK_ATTEMPT,
  PROPOSAL_ATTEMPT,
} from '@replays/domain/value-objects/judging-attempt';
import type { PairJudgment } from '@replays/domain/value-objects/pair-judgment';
import {
  type JudgeReading,
  TeamJudge,
} from '@replays/domain/value-objects/team-judge.vo';
import {
  changeJudgingRow,
  toChangeJudging,
} from '@replays/infrastructure/persistence/drizzle/mappers/change-judging.mapper';
import {
  sideBySideJudgingRow,
  toSideBySideJudging,
} from '@replays/infrastructure/persistence/drizzle/mappers/side-by-side-judging.mapper';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const FIRST = A_JUDGE;
const ANOTHER = TeamJudge.of({
  harness: 'claude-code',
  profile: 'careful',
  model: 'another judge',
  effort: 'high',
});

const RUN = RunId.of('replay_1');
const OTHER = RunId.of('replay_2');
const REFERENCE = acceptedOf(RunId.of('original_1'));

const CLAIM = 'It drains.';
const CRITERIA = JudgeCriteria.of({ claims: [CLAIM] });

// Longer than any judging waits, is held or backs off before Spotlight looks at it again.
const UNTIL_DUE_MS = 15 * 60 * 1000;

const KINDS = [
  'a run',
  'a run, a second time',
  'a run its ceiling stopped, once its replay resumes',
  'the pattern claim on a run',
  'the work people sent back',
  'two runs side by side',
  'the claims a proposal changes',
] as const;

type Kind = (typeof KINDS)[number];

// Asked for again after it was stored, so its replay names its judge.
const ASKED_AGAIN: ReadonlySet<Kind> = new Set<Kind>([
  'a run, a second time',
  'a run its ceiling stopped, once its replay resumes',
]);

const STEPS = [
  'the first judge is set',
  'another judge is set',
  'the judge is taken away',
  'Spotlight looks, and the judge is still at it',
  'Spotlight looks, and the judge answers',
  'Spotlight looks, and the answer is unreadable',
] as const;

type Step = (typeof STEPS)[number];

interface History {
  readonly kind: Kind;
  // As before judgings kept their judge.
  readonly storedWithoutJudge: boolean;
  readonly steps: readonly Step[];
}

type Who = 'first' | 'another';

interface After {
  // The judge each session was asked of, in turn.
  readonly asked: readonly Who[];
  // What the reading was told, in turn.
  readonly told: readonly string[];
}

const nameOf = (model: string): Who =>
  model === FIRST.model ? 'first' : 'another';

const verdictOf = (who: Who): string => `the verdict of the ${who} judge`;

// How many unreadable answers end it: a judging of two runs asks for two sessions at once, so it is asked less often.
const UNREADABLE_AT_MOST = (kind: Kind): number =>
  kind === 'two runs side by side' ? 2 : 3;

const UNREADABLE: { readonly judged: false; readonly failure: 'unreadable' } = {
  judged: false,
  failure: 'unreadable',
};

const answerOf = (model: string): ChangeJudgment => ({
  judged: true,
  reference: true,
  claimResults: [true],
  inapplicable: [],
  reasons: [],
  guidance: null,
  question: 'change',
  model,
});

const toldBy = (event: DomainEvent): readonly string[] => {
  if (event instanceof ChangeJudged || event instanceof SideBySideJudged) {
    return [verdictOf(nameOf(event.verdict.model))];
  }

  return event instanceof ChangeJudgingFailed ||
    event instanceof SideBySideJudgingFailed
    ? [event.failure.code]
    : [];
};

// Each judging is written as its row and read back from it, as from the database.
class StoredChangeJudgings extends InMemoryChangeJudgings {
  override async add(judging: ChangeJudging): Promise<void> {
    await super.add(judging);
    this.readBack();
  }

  override async save(judging: ChangeJudging): Promise<void> {
    await super.save(judging);
    this.readBack();
  }

  private readBack(): void {
    for (const [key, each] of this.stored) {
      this.stored.set(key, toChangeJudging(changeJudgingRow(each)));
    }
  }

  forgetJudge(): void {
    for (const [key, each] of this.stored) {
      this.stored.set(
        key,
        toChangeJudging({ ...changeJudgingRow(each), judgedBy: null }),
      );
    }
  }
}

class StoredSideBySideJudgings extends InMemorySideBySideJudgings {
  override async add(judging: SideBySideJudging): Promise<void> {
    await super.add(judging);
    this.readBack();
  }

  override async save(judging: SideBySideJudging): Promise<void> {
    await super.save(judging);
    this.readBack();
  }

  private readBack(): void {
    for (const [key, each] of this.stored) {
      this.stored.set(key, toSideBySideJudging(sideBySideJudgingRow(each)));
    }
  }

  forgetJudge(): void {
    for (const [key, each] of this.stored) {
      this.stored.set(
        key,
        toSideBySideJudging({ ...sideBySideJudgingRow(each), judgedBy: null }),
      );
    }
  }
}

interface Bench {
  look(answer: 'waits' | 'answers' | 'unreadable'): Promise<void>;
  readonly asked: () => readonly string[];
  readonly events: readonly DomainEvent[];
}

const ASKED = {
  workspaceId: STATION.workspaceId,
  teamId: STATION.teamId,
  criteria: CRITERIA,
  judgedBy: FIRST.identity,
};

const sideBySide = async (
  reading: () => JudgeReading,
  clock: ClockPort,
  storedWithoutJudge: boolean,
): Promise<Bench> => {
  const judgings = new StoredSideBySideJudgings();
  const judge = new FakePairJudge();
  const work = new WorkSideBySideJudgings(
    judgings,
    judge,
    { comparisonNeeded: async () => true },
    judgesReading(reading),
    new InMemoryJudgeRefusals(),
    clock,
    TRANSACTION,
    QUIET,
    { report: () => undefined },
    telemetryInMemory(),
  );

  await new RequestSideBySideJudging(judgings, TRANSACTION, clock).request({
    ...ASKED,
    run: RUN,
    other: OTHER,
    reference: REFERENCE,
  });

  if (storedWithoutJudge) {
    judgings.forgetJudge();
  }

  const orders = [...judgings.stored.values()].flatMap((each) => each.orders);

  return {
    look: async (answer) => {
      const now = reading();

      judge.awaiting = answer === 'waits';
      judge.answer =
        answer === 'answers' && now.status === 'set'
          ? ({
              judged: true,
              passes: orders.map((order) => ({
                ownShownFirst: order === 'run-first',
                outcome: 'win',
                reasons: [],
              })),
              model: now.judge.model,
            } satisfies PairJudgment)
          : UNREADABLE;
      await work.processDue();
      await work.idle();
    },
    asked: () => judge.orders.map((each) => each.judge.model),
    events: judgings.events,
  };
};

const ofOneRun = async (
  kind: Exclude<Kind, 'two runs side by side'>,
  reading: () => JudgeReading,
  clock: ClockPort,
  storedWithoutJudge: boolean,
): Promise<Bench> => {
  const judgings = new StoredChangeJudgings();
  const judge = new FakeChangeJudge();
  const requests = new RequestChangeJudging(judgings, TRANSACTION, clock);
  const work = new WorkChangeJudgings(
    judgings,
    judge,
    { judgingAtCeiling: async () => 'judges' },
    { needed: async () => true },
    judgesReading(reading),
    new InMemoryJudgeRefusals(),
    clock,
    TRANSACTION,
    QUIET,
    { report: () => undefined },
    telemetryInMemory(),
  );
  const look: Bench['look'] = async (answer) => {
    const now = reading();

    judge.awaiting = answer === 'waits';
    judge.answer =
      answer === 'answers' && now.status === 'set'
        ? answerOf(now.judge.model)
        : UNREADABLE;
    await work.processDue();
    await work.idle();
  };
  const keeps = async (attempt: JudgingAttempt): Promise<void> => {
    for (const [key, each] of judgings.stored) {
      if (each.attempt !== attempt) {
        judgings.stored.delete(key);
      }
    }
  };
  const wasStored = (): void => {
    if (storedWithoutJudge) {
      judgings.forgetJudge();
    }
  };
  const own = {
    runId: RUN,
    workspaceId: STATION.workspaceId,
    teamId: STATION.teamId,
    reference: REFERENCE.run,
    referenceStacks: REFERENCE.stacks,
    now: clock.now(),
  };

  switch (kind) {
    case 'a run':
      await requests.request({ ...ASKED, run: RUN, reference: REFERENCE });
      wasStored();
      break;
    case 'a run its ceiling stopped, once its replay resumes':
      await requests.request({ ...ASKED, run: RUN, reference: REFERENCE });
      for (const each of judgings.stored.values()) {
        await judgings.save(each.stoppedBeforeJudging(clock.now()));
      }
      wasStored();
      await requests.request({ ...ASKED, run: RUN, reference: REFERENCE });
      break;
    case 'a run, a second time':
      await requests.request({ ...ASKED, run: RUN, reference: REFERENCE });
      await look('answers');
      wasStored();
      await requests.requeue(RUN, FIRST.identity);
      break;
    case 'the pattern claim on a run':
      await requests.request({
        ...ASKED,
        run: RUN,
        reference: REFERENCE,
        claim: { text: CLAIM, marks: ONE_CLAIM_MARK },
      });
      await keeps(3);
      wasStored();
      break;
    case 'the work people sent back':
      await judgings.add(
        ChangeJudging.ownWork({
          ...own,
          criteria: CRITERIA,
          judgedBy: FIRST.identity,
        }),
      );
      await keeps(OWN_WORK_ATTEMPT);
      wasStored();
      break;
    case 'the claims a proposal changes':
      await judgings.add(
        ChangeJudging.proposalMarking({ ...own, claims: [CLAIM] }),
      );
      await keeps(PROPOSAL_ATTEMPT);
      wasStored();
      break;
  }

  judge.orders.splice(0);
  judgings.events.splice(0);

  return {
    look,
    asked: () => judge.orders.map((each) => each.judge.model),
    events: judgings.events,
  };
};

oracleProperty({
  id: 'replays-judged-by-one-judge',
  law: {
    statement:
      'A replayed run gets the verdict of one judge only: the team’s judge its replay was started under. That holds for its first judging, its second, the mark of a pattern claim, the work people sent back that a calibration has judged, and two runs side by side. Once another judge is set, the next look ends the judging without a verdict, says that the judge changed, and asks the new judge for nothing, also after a session of the first judge was under way or gave no readable answer. While the team has no judge, nothing is asked and nothing ends; when the first judge is set again, it goes on. One stored without a judge, as before judgings kept it, takes the judge of its replay when it is asked for again; otherwise the first judge asked is its own from then on. The claims a judge proposal changes are the exception: whichever judge is set is asked, so their marks never end because the judge changed. What a judging came to is told once and stays.',
    authority:
      "change-judging.aggregate.ts, at judgedOn: 'Still unnamed, it takes that judge; named, a judging whose judge changed ends, so no verdict of another judge counts for the reading it belongs to.' At requeued: 'One stored before judgings named their judge takes its replay's, so no other judge answers for it.' At ownWork: 'judged by a calibration's judge against the change people accepted in the end'. work-change-judgings.service.ts: 'Only its own judge's verdict counts: one whose team judge changed since it was asked ends, never judged by another.' and 'without one that can judge, the judging is held, never judged by another model.'",
    limits:
      'One judging at a time, up to four steps, or three where it was stored without a judge, and Spotlight looks only when it is due. Each judging is stored as its row and read back in between, but not in Postgres: change-judging-repository.e2e-spec.ts does that for the judging of one run. A change of judge and back that no look falls between goes unnoticed, as it asks nobody else. Which replays stop when the judge changes is in search-judges. What follows an ending is not checked here: a calibration left with no second verdict to compare says that the judge could not be read (set-health.spec.ts). A judge proposal can rest on the marks of two judges; ended marks would decline it, and the next proposal could then ask for its own.',
  },
  owns: [
    'src/contexts/replays/domain/aggregates/change-judging.aggregate.ts#ChangeJudging.judgedOn',
    'src/contexts/replays/domain/aggregates/change-judging.aggregate.ts#ChangeJudging.requeued',
    'src/contexts/replays/domain/aggregates/change-judging.aggregate.ts#ChangeJudging.reopened',
    'src/contexts/replays/domain/aggregates/change-judging.aggregate.ts#ChangeJudging.failed',
    'src/contexts/replays/domain/aggregates/change-judging.aggregate.ts#ChangeJudging.recordJudgment',
    'src/contexts/replays/domain/aggregates/side-by-side-judging.aggregate.ts#SideBySideJudging.judgedOn',
    'src/contexts/replays/infrastructure/persistence/drizzle/mappers/change-judging.mapper.ts#changeJudgingRow',
    'src/contexts/replays/infrastructure/persistence/drizzle/mappers/change-judging.mapper.ts#toChangeJudging',
    'src/contexts/replays/infrastructure/persistence/drizzle/mappers/side-by-side-judging.mapper.ts#sideBySideJudgingRow',
    'src/contexts/replays/infrastructure/persistence/drizzle/mappers/side-by-side-judging.mapper.ts#toSideBySideJudging',
  ],
  histories: KINDS.flatMap((kind) =>
    [false, true].flatMap((storedWithoutJudge) =>
      sequences(STEPS, storedWithoutJudge ? 3 : 4).map((steps): History => ({
        kind,
        storedWithoutJudge,
        steps,
      })),
    ),
  ),
  label: ({ kind, storedWithoutJudge, steps }) =>
    `${kind}${storedWithoutJudge ? ', stored without a judge' : ''}: ${steps.join('; ') || 'nothing'}`,
  model: ({ kind, storedWithoutJudge, steps }): readonly After[] => {
    let set: Who | null = 'first';
    let its: Who | null =
      storedWithoutJudge && !ASKED_AGAIN.has(kind) ? null : 'first';
    let unreadable = 0;
    const asked: Who[] = [];
    const told: string[] = [];

    return steps.map((step): After => {
      if (step === 'the first judge is set') {
        set = 'first';
      } else if (step === 'another judge is set') {
        set = 'another';
      } else if (step === 'the judge is taken away') {
        set = null;
      } else if (set !== null && told.length === 0) {
        its = kind === 'the claims a proposal changes' ? set : (its ?? set);

        if (its !== set) {
          told.push('judge-changed');
        } else {
          asked.push(set);

          if (step === 'Spotlight looks, and the judge answers') {
            told.push(verdictOf(set));
          }
          if (step === 'Spotlight looks, and the answer is unreadable') {
            unreadable += 1;

            if (unreadable === UNREADABLE_AT_MOST(kind)) {
              told.push('unreadable');
            }
          }
        }
      }

      return { asked: [...asked], told: [...told] };
    });
  },
  driver: noting(
    async ({ kind, storedWithoutJudge, steps }: History, observe) => {
      let now = NOW;
      let reading: JudgeReading = {
        status: 'set',
        judge: FIRST,
        profile: A_JUDGE_PROFILE,
      };
      const clock: ClockPort = { now: () => now, sleep: async () => {} };
      const bench =
        kind === 'two runs side by side'
          ? await sideBySide(() => reading, clock, storedWithoutJudge)
          : await ofOneRun(kind, () => reading, clock, storedWithoutJudge);
      const after: After[] = [];

      for (const step of steps) {
        now = new Date(now.getTime() + UNTIL_DUE_MS);

        switch (step) {
          case 'the first judge is set':
            reading = { status: 'set', judge: FIRST, profile: A_JUDGE_PROFILE };
            break;
          case 'another judge is set':
            reading = {
              status: 'set',
              judge: ANOTHER,
              profile: A_JUDGE_PROFILE,
            };
            break;
          case 'the judge is taken away':
            reading = { status: 'unset' };
            break;
          case 'Spotlight looks, and the judge is still at it':
            await bench.look('waits');
            break;
          case 'Spotlight looks, and the judge answers':
            await bench.look('answers');
            break;
          case 'Spotlight looks, and the answer is unreadable':
            await bench.look('unreadable');
            break;
        }

        after.push({
          asked: bench.asked().map(nameOf),
          told: bench.events.flatMap(toldBy),
        });
      }

      observe('after each', after);
    },
  ),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'after each',
      'one judge judges it',
      seen(observations, 'after each'),
      expected,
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
      name: 'a judge nobody asked answers',
      law: 'one judge judges it',
      history: { enumerated: 0 },
      corrupt: saying('after each', [
        { asked: ['another'], told: [verdictOf('another')] },
      ]),
    },
  ],
});
