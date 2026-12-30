import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import {
  actingAs,
  LINE,
  openFrom,
  PEOPLE,
  RANK,
  stationAt,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { type NewNote, Task } from '@work/domain/aggregates/task.aggregate';
// Maya tags Juno on a task, and Juno takes the task over with the question that it asks. Who has the question afterwards?
//
//   juno never had this question                              // → it wakes juno once more, so juno keeps it
//   it woke juno before, and people got it                    // → it wakes nobody. juno answers in the run of the tag, or people get it
//   it took the question from milo                          // → it wakes nobody either, also when juno had it first
//   it took the question back from milo before anybody heard that milo had it // → its own wake-up stays, so juno keeps it
//   maya tagged juno twice, and the other run is still to come // → juno keeps it until that run is over too
//   the news of the end comes before the question could wake juno  // → juno keeps it
//   old news comes again, after maya handed the question back once more // → nothing
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import type { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

import { MINUTE } from './agent-work-in-memory';
import { noting, saying, seen } from './histories';
import { type End, ENDS, JUNO, MILO, Questions } from './questions-in-memory';

const OVER = 15 * MINUTE;

// ---- What the rule says ----

const BEFORE = [
  'it never had the question',
  'it ended without a word',
  'it passed the question on',
  'maya stopped it',
  'both of its runs failed',
  'its wake-up was refused while it waited',
  'people got it from milo',
  'milo had it',
  // In a thread of its own, the run for it began at once.
  'milo had it since, and its own wake-up had not begun',
  'milo had it since, and the news of that comes after juno took it back',
] as const;

const TAGS = [
  'once',
  'twice, the second time while it works',
  'twice, before its run for them',
] as const;

const DOES = [
  'nothing',
  'answers',
  'passes the question on',
  'takes the task over',
  'takes the task over and answers',
  'takes the task over and passes the question on',
  'takes the task over, and maya answers',
  'takes the task over, and maya answers, and the task asks something else',
] as const;

const HEARD = [
  'once',
  'twice',
  'before Agents hears of it',
  'before the question could wake it',
  'again, after maya handed it back once more',
] as const;

const RUN_ENDS = Object.keys(ENDS).filter(
  (each): each is keyof typeof ENDS =>
    // Spotlight does so only with a run that is for nothing but questions.
    each in ENDS && each !== 'Spotlight stops it, as it takes too long',
);

const PLACES = ['its main chat', 'a thread of its own'] as const;

interface History {
  // Where a question of the task wakes juno. A tag always does so in the main chat.
  readonly place: (typeof PLACES)[number];
  readonly before: (typeof BEFORE)[number];
  readonly tags: (typeof TAGS)[number];
  readonly does: (typeof DOES)[number];
  readonly end: keyof typeof ENDS;
  // From when it took the task over until its run ended.
  readonly works: number;
  readonly heard: (typeof HEARD)[number];
}

interface Expected {
  // What people got since maya tagged juno, and how long after juno had it.
  readonly left: readonly { readonly why: string; readonly after: number }[];
  readonly isWith: 'juno' | 'nobody';
  // How many wake-ups for questions came since then, or still waited then, without those that did not begin before the question was settled.
  readonly woke: number;
}

const isNewTo = (before: History['before']): boolean =>
  before === 'it never had the question' ||
  before === 'people got it from milo';

// Its own wake-up for the question still waits, as nobody heard in time that milo had it. In a thread of its own it waits
// for nothing, so its run began at once.
const stillWaits = ({
  place,
  before,
}: Pick<History, 'place' | 'before'>): boolean =>
  place === 'its main chat' &&
  before ===
    'milo had it since, and the news of that comes after juno took it back';

// Its own run for the question works on beside the run of the tag, also while milo has the question.
const stillWorks = ({
  place,
  before,
}: Pick<History, 'place' | 'before'>): boolean =>
  place === 'a thread of its own' && before.startsWith('milo had it since');

// The runs of tags and of the question do not wait for each other there. So the first tag gets its run at once, and only
// the second one waits, for that.
const isOtherTagToCome = ({
  place,
  tags,
}: Pick<History, 'place' | 'tags'>): boolean =>
  tags === 'twice, the second time while it works' ||
  (place === 'a thread of its own' &&
    tags === 'twice, before its run for them');

const isFromMilo = (before: History['before']): boolean =>
  before.startsWith('milo had it');

const expectedOf = (history: History): Expected => {
  const { before, does, end, works, heard } = history;
  const isNew = isNewTo(before);
  // It goes on with the 15 minutes that milo had, or it had itself.
  const over = isFromMilo(before) ? OVER - MINUTE : OVER;
  const isStillToCome = isNew || stillWaits(history);
  // One that is settled wakes nobody, and its wake-up is gone if it still waited.
  const woke = isStillToCome && does === 'takes the task over' ? 1 : 0;
  const leftAfter = (why: string, after: number, limit = over) => ({
    why: after >= limit ? 'too-late' : why,
    after,
  });

  switch (does) {
    case 'nothing':
    case 'answers':
    case 'passes the question on':
    case 'takes the task over and answers':
    case 'takes the task over, and maya answers':
      return { left: [], isWith: 'nobody', woke };
    case 'takes the task over and passes the question on':
      return { left: [leftAfter('passed-on', 0)], isWith: 'nobody', woke };
    case 'takes the task over, and maya answers, and the task asks something else':
      return { left: [], isWith: 'juno', woke: woke + 1 };
    case 'takes the task over':
  }

  // It comes too late for the run of the other tag, so another one is still to come.
  if (isNew && heard === 'before the question could wake it') {
    return { left: [], isWith: 'juno', woke };
  }

  if (isOtherTagToCome(history)) {
    // The other run ends a minute later, without a word. A new question is in it too.
    return {
      left: [leftAfter('said-nothing', works + MINUTE)],
      isWith: 'nobody',
      woke,
    };
  }

  if (isStillToCome || stillWorks(history)) {
    return { left: [], isWith: 'juno', woke };
  }

  return {
    left: [
      leftAfter(ENDS[end].why, works),
      ...(heard === 'again, after maya handed it back once more'
        ? [leftAfter('said-nothing', MINUTE, OVER)]
        : []),
    ],
    isWith: 'nobody',
    woke,
  };
};

// How the runs ended that juno had for the question before.
const FIRST: Readonly<Record<(typeof BEFORE)[number], readonly End[]>> = {
  'it never had the question': [],
  'its wake-up was refused while it waited': [],
  'people got it from milo': [],
  'milo had it': [],
  'milo had it since, and its own wake-up had not begun': [],
  'milo had it since, and the news of that comes after juno took it back': [],
  'it ended without a word': ['it ends without a word'],
  'it passed the question on': ['it passes the question on'],
  'maya stopped it': ['maya stops it'],
  'both of its runs failed': [
    'it fails, and keeps its session',
    'it fails, and keeps its session',
  ],
};

// ---- Every history ----

const canBe = (history: History): boolean => {
  const { before, tags, does, works, heard } = history;
  const isNew = isNewTo(before);

  // Only a run of juno makes tags wait for the next one.
  if (FIRST[before].length === 0 && tags === 'twice, before its run for them') {
    return false;
  }

  // The rest is about a question that juno has at the end.
  if (does !== 'takes the task over' && works !== MINUTE) {
    return false;
  }

  // Maya tagged juno before the task asked. With a tag after that the question would be put to juno.
  if (
    isFromMilo(before) &&
    (tags !== 'once' || !does.startsWith('takes the task over'))
  ) {
    return false;
  }

  if (does.endsWith('something else') && tags !== 'once') {
    return false;
  }

  return (
    heard !== 'again, after maya handed it back once more' ||
    (does === 'takes the task over' &&
      !isOtherTagToCome(history) &&
      !isNew &&
      !isFromMilo(before))
  );
};

const HISTORIES: readonly History[] = PLACES.flatMap((place) =>
  BEFORE.flatMap((before) =>
    TAGS.flatMap((tags) =>
      DOES.flatMap((does) =>
        RUN_ENDS.flatMap((end) =>
          [MINUTE, OVER - 1, OVER].flatMap((works) =>
            HEARD.map((heard) => ({
              place,
              before,
              tags,
              does,
              end,
              works,
              heard,
            })),
          ),
        ),
      ),
    ),
  ),
).filter(canBe);

// ---- Work and Agents ----

class HandingBack extends Questions {
  // Since it had the question.
  readonly leftAfter: { readonly why: string; readonly after: number }[] = [];

  woke = 0;

  async goes(history: History): Promise<void> {
    const { before, tags, does, end, works, heard } = history;
    const isTaggedBefore = tags === 'twice, before its run for them';

    await this.starts(history);

    for (const [at, each] of FIRST[before].entries()) {
      this.passes(MINUTE);

      if (isTaggedBefore && at === FIRST[before].length - 1) {
        await this.tagged();
        await this.tagged();
      }

      await this.ends(each);
    }

    const wokeBefore = stillWaits(history) ? 0 : this.questionWakeUps;

    if (!isTaggedBefore && !isFromMilo(before)) {
      this.passes(MINUTE);
      await this.tagged();
    }

    this.passes(MINUTE);

    if (tags === 'twice, the second time while it works') {
      await this.tagged();
    }

    if (heard === 'before the question could wake it') {
      this.late = [];
    }

    await this.replies(does);
    this.passes(works);
    this.agentsHearsLast = heard === 'before Agents hears of it';
    await this.ends(end, async () => {}, heard === 'twice' ? 2 : 1);
    this.agentsHearsLast = false;
    await this.catchesUp();
    this.counts();

    if (isOtherTagToCome(history)) {
      this.passes(MINUTE);
      await this.ends('it ends without a word');
      this.counts();
    }

    if (heard === 'again, after maya handed it back once more') {
      this.passes(MINUTE);
      await this.tagged();
      this.passes(MINUTE);
      await this.replies('takes the task over');
      await this.hearsAgain();
      this.counts();
      this.passes(MINUTE);
      await this.ends('it ends without a word');
      this.counts();
    }

    this.woke = this.questionWakeUps - wokeBefore;
  }

  private hadItAt = 0;

  private counted: number | null = null;

  private get questionWakeUps(): number {
    return this.agents.wakeUps
      .flatMap(({ causes }) => causes)
      .filter(({ key }) => key.startsWith('task-asked:')).length;
  }

  // What went to people before maya tagged juno is not counted.
  private counts(): void {
    for (const { why, at } of this.left.slice(this.counted ?? 0)) {
      this.leftAfter.push({ why, after: at - this.hadItAt });
    }

    this.counted = this.left.length;
  }

  private async starts(history: History): Promise<void> {
    const { before } = history;

    switch (before) {
      case 'it never had the question':
        this.task = this.added(null).askedAbout(this.asking(), null);
        break;
      case 'people got it from milo':
        this.task = this.added(MILO)
          .askedAbout(this.asking(), null)
          .leftToPeople(null, this.now, 'said-nothing');
        break;
      case 'its wake-up was refused while it waited':
        await this.isRefused();
        break;
      case 'milo had it':
      case 'milo had it since, and its own wake-up had not begun':
      case 'milo had it since, and the news of that comes after juno took it back':
        // Juno works on the tag already when the task asks.
        this.task = this.added(before === 'milo had it' ? MILO : JUNO);
        await this.tagged();
        await this.tagged(MILO);
        this.task = this.task.askedAbout(this.asking(), null);

        if (
          before ===
          'milo had it since, and the news of that comes after juno took it back'
        ) {
          this.lateOver = [];
        }

        if (before !== 'milo had it') {
          // Its wake-up for the question waits behind that run, or has one of its own beside it.
          await this.settles();
          this.passes(1);
          this.task = this.task.takenOver(
            this.said('I take it.', Voice.agent(MILO)),
          );
        }

        break;
      case 'it ended without a word':
      case 'it passed the question on':
      case 'maya stopped it':
      case 'both of its runs failed':
    }

    await this.settles();
  }

  // Juno is paused while its wake-up for the question waits, and goes on then.
  private async isRefused(): Promise<void> {
    for (const event of this.task.pullEvents()) {
      await this.hears(event);
    }

    this.agents.pauses();
    await this.settles();
    this.agents.resumes();
  }

  private asking(): NewNote {
    return this.said('Which table?', Voice.station());
  }

  private added(agent: SpeakingAgent | null): Task {
    return Task.add({
      line: LINE,
      at: stationAt('implementation').id,
      title: TaskTitle.of('Fix the login'),
      rank: RANK,
      startedByAgent: agent && AgentStart.onItsOwn(agent),
      proposedIn: this.origin,
      now: this.now,
      newId: () => 'task_1',
    });
  }

  private async tagged(agent = JUNO): Promise<void> {
    this.task = this.task.tagAgents(
      [agent],
      this.said(`${agent.name}, please take it.`, Voice.person(PEOPLE.maya)),
      actingAs(PEOPLE.maya),
      TeamMembers.of([PEOPLE.maya]),
    );
    await this.settles();
  }

  private async replies(does: History['does']): Promise<void> {
    this.counted ??= this.left.length;
    this.hadItAt = this.sinceStart;

    if (does.startsWith('takes the task over')) {
      await this.says('take-over');
      await this.settles();

      if (this.lateOver) {
        await this.catchesUp();
      }
    }

    if (does === 'answers' || does === 'takes the task over and answers') {
      await this.says('answer');
    } else if (does.endsWith('passes the question on')) {
      await this.says('pass-on');
    } else if (does.includes('maya answers')) {
      this.task = this.task.answerAs(
        actingAs(PEOPLE.maya),
        openFrom(this.task),
        this.said('Users.', Voice.person(PEOPLE.maya)),
      );

      if (does.endsWith('something else')) {
        this.task = this.task.askedAbout(
          this.said('Which column?', Voice.station()),
          this.task.currentRunId,
        );
      }
    }

    await this.settles();
  }
}

const RULE =
  'juno has a question only while a run for it is there or still to come';

const OPEN = 'no thread stays open for nothing';

oracleProperty({
  id: 'work-handed-back-questions',
  law: {
    statement:
      'A question wakes an agent once. When a person tags the agent later and it takes the task over with the same question, no other run starts for it: the agent answers in the run of the tag. When that run ends and the agent still has the question, people get it at once, for the reason that the run ended, or because its time is over. The agent keeps it while another tag of it on the task still has a run to come. It also keeps a question that never woke it, because that one is about to: also when the end of the run is heard first. And it keeps one that its own run still works on, beside the run of the tag. The same holds when the agent takes the question from another agent, which is no new question to it, and when its wake-up was refused before. News of an end that is older than the turn of the agent changes nothing.',
    authority:
      'The coordinator of the plan for reliable agents, 2026-12-29: when the run of a tag ends and the agent has the open question, with no wake-up of this question waiting or running, people get it at once, with the same reasons as after the run of a question. It spends nothing new.',
    limits:
      'One question of one agent, in its main chat or a thread of its own. An agent that takes a task over in another run than that of a tag is not covered: people get the question when its 15 minutes are over.',
  },
  owns: [
    'src/contexts/work/domain/services/agent-turns.ts#AgentTurns.isLeftLying',
    'src/contexts/work/domain/services/agent-turns.ts#AgentTurns.isOldNews',
  ],
  histories: HISTORIES,
  label: ({ place, before, tags, does, end, works, heard }) =>
    `in ${place}: ${before}; tagged ${tags}; ${does}; after ${works} ms: ${end}; heard ${heard}`,
  model: expectedOf,
  driver: noting(async (history, observe) => {
    const handing = new HandingBack(history.place === 'a thread of its own');

    await handing.goes(history);

    observe('result', {
      left: handing.leftAfter,
      isWith: handing.isWith,
      woke: handing.woke,
    });
    observe('open', handing.openForNothing);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('result', RULE, seen(observations, 'result'), expected) ??
    differs('open', OPEN, seen(observations, 'open'), 0) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'the question stays with juno',
      law: RULE,
      history: { enumerated: 0 },
      corrupt: saying('result', { left: [], isWith: 'juno', woke: 0 }),
    },
  ],
});
