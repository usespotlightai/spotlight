// How many of the questions that agents had first they handled themselves, as the People page says it.
//
//   answered, answered, passed on, too late    // → 3 of 4
//   answered, paused, a person deleted it      // → 1 of 1, and both others are shown
//   paused, not known                          // → no share, not 0 of 0
import type { InsightsReaderPort } from '@insights/application/ports/insights-reader.port';
import type { PeoplePort } from '@insights/application/ports/people.port';
import { ReadInsightsPeopleHandler } from '@insights/application/queries/handlers/read-insights-people.handler';
import { ReadInsightsPeopleQuery } from '@insights/application/queries/read-insights-people.query';
import type { TeamScopes } from '@insights/application/services/team-scopes.service';
import type { PeopleCounts } from '@insights/domain/services/people-counts';
import { InsightsPeriod } from '@insights/domain/value-objects/insights-period.vo';
import { InsightsPeopleResponseDto } from '@insights/presentation/http/dto/insights-people.response.dto';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { REASONS } from '../support/question-lives';
import { noting, saying, seen } from './histories';

const OUTCOMES = ['answered', ...REASONS, 'not known'] as const;

type Outcome = (typeof OUTCOMES)[number];

// What each is called on the page, and whether it counts for the agent, against it, or not at all.
const SHOWN: Readonly<
  Record<Outcome, readonly [string, 'for' | 'against' | 'not at all']>
> = {
  answered: ['answered', 'for'],
  'passed-on': ['passedOn', 'for'],
  'too-late': ['tooLate', 'against'],
  'run-failed': ['runFailed', 'against'],
  'said-nothing': ['saidNothing', 'against'],
  'at-ceiling': ['atCeiling', 'against'],
  paused: ['paused', 'not at all'],
  'agent-gone': ['agentGone', 'not at all'],
  stopped: ['stopped', 'not at all'],
  'needs-a-person': ['needsAPerson', 'not at all'],
  'may-not-answer': ['mayNotAnswer', 'not at all'],
  'not known': ['notKnown', 'not at all'],
};

// Every choice of up to that many, in one order.
const choices = (most: number, from = 0): (readonly Outcome[])[] =>
  most === 0
    ? [[]]
    : [
        [],
        ...OUTCOMES.flatMap((each, place) =>
          place < from
            ? []
            : choices(most - 1, place).map((rest) => [each, ...rest]),
        ),
      ];

const HISTORIES = choices(5);

const PERIOD = InsightsPeriod.of('7d', new Date('2026-12-29T12:00:00.000Z'));

const timesOf = (outcomes: readonly Outcome[], one: Outcome): number =>
  outcomes.filter((each) => each === one).length;

const NO_LOAD: PeopleCounts['load']['current'] = {
  asks: 0,
  unanswered: 0,
  toAnswer: { p50: null, p90: null, count: 0 },
  askedTaskIds: [],
  tasks: 0,
  runs: 0,
  sentBack: 0,
  dismissed: 0,
  dismissedTaskIds: [],
};

const RULE = 'the share is of what agents answer for, and all is shown';

oracleProperty({
  id: 'insights-handled-questions',
  law: {
    statement:
      'The People page counts each question that an agent had first once, under what became of it, and these counts add up to all of them. The share that agents handled is those that they answered or passed on, of these and those for which they were too late, their run failed, they said nothing or they were at their ceiling. A question that people got because the agent was paused or deleted, a person stopped the run, only a person could answer it, or it could only read and propose, is shown and never moves the share. Neither does one of which nobody knows why. Where nothing counts there is no share, which is not 0%.',
    authority:
      "The owner's plan for reliable agents, part 9, and the decision of 2026-12-29 on what counts against an agent: not what a person or a rule took from it, but the ceiling does.",
    limits:
      'It begins with the counts that the database gives, which agent-questions-insights.e2e-spec.ts checks against the lives of questions. A question that a person took while an agent had it is in none of them. How a correction is counted, and the words on the page, are not here.',
  },
  owns: [
    'src/contexts/insights/domain/services/people-counts.ts#handledShareOf',
    'src/contexts/insights/presentation/http/dto/insights-people.response.dto.ts#AgentAnswersResponseDto',
  ],
  histories: HISTORIES,
  label: (outcomes) => outcomes.join(', ') || 'no question',
  model: (outcomes) => {
    const counting = (how: 'for' | 'against'): number =>
      outcomes.filter((each) => SHOWN[each][1] === how).length;
    const all = counting('for') + counting('against');

    return {
      shown: Object.fromEntries(
        OUTCOMES.map((each) => [SHOWN[each][0], timesOf(outcomes, each)]),
      ),
      // In thousandths, as thirds are no exact numbers.
      share: all === 0 ? null : Math.round((counting('for') * 1000) / all),
    };
  },
  driver: noting(async (outcomes, observe) => {
    const times = (one: Outcome): number => timesOf(outcomes, one);
    const handler = new ReadInsightsPeopleHandler(
      partial<TeamScopes>({
        scope: async () =>
          partial<Awaited<ReturnType<TeamScopes['scope']>>>({
            access: partial<Awaited<ReturnType<TeamScopes['scope']>>['access']>(
              {
                workspaceId: WorkspaceId.of('ws_1'),
                teamId: TeamId.of('team_1'),
              },
            ),
            period: PERIOD,
          }),
      }),
      partial<InsightsReaderPort>({
        peopleCounts: async () => ({
          load: { current: NO_LOAD, previous: NO_LOAD },
          agentAnswers: {
            answered: times('answered'),
            left: {
              'passed-on': times('passed-on'),
              'too-late': times('too-late'),
              'run-failed': times('run-failed'),
              'said-nothing': times('said-nothing'),
              paused: times('paused'),
              'at-ceiling': times('at-ceiling'),
              'agent-gone': times('agent-gone'),
              stopped: times('stopped'),
              'needs-a-person': times('needs-a-person'),
              'may-not-answer': times('may-not-answer'),
            },
            leftUnknown: times('not known'),
            corrected: 0,
          },
          adoption: partial<PeopleCounts['adoption']>({ people: [] }),
        }),
      }),
      { onTeam: async () => new Map() },
      partial<PeoplePort>({ namesOf: async () => new Map() }),
    );
    const { agentAnswers } = new InsightsPeopleResponseDto(
      await handler.execute(
        new ReadInsightsPeopleQuery('team_1', partial({}), '7d'),
      ),
    );

    observe('page', {
      shown: agentAnswers && {
        answered: agentAnswers.answered,
        passedOn: agentAnswers.passedOn,
        ...agentAnswers.reasons,
      },
      share:
        agentAnswers && agentAnswers.handledShare !== null
          ? Math.round(agentAnswers.handledShare * 1000)
          : null,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('page', RULE, seen(observations, 'page'), expected) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'no question is 0%',
      law: RULE,
      history: { enumerated: 0 },
      corrupt: saying('page', { shown: {}, share: 0 }),
    },
  ],
});
