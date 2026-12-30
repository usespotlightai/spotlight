import type { GoalResponseDto } from '@/lib/api';
import { hoursAgo } from '@/mocks/clock';
import { perWorld } from '@/mocks/world';
import { MAYA } from '@/mocks/world/people';
import { DELIVERY_ID, INCIDENTS_ID } from '@/mocks/world/platform';

export const RATE_LIMITS: GoalResponseDto = {
  id: 'goal_rate_limits',
  agentId: 'juno',
  chatId: 'chat_juno',
  runId: 'run_juno_1',
  title: 'Limit every public endpoint',
  state: 'active',
  terms: {
    doneWhen:
      '- Every public endpoint answers 429 over its limit\n- The limits are documented\n- No customer hit a limit in the first week',
    lineIds: [DELIVERY_ID],
    budgetDollars: 200,
  },
  wantedTerms: null,
  plan: '1. Limit the gateway\n2. Move each endpoint to the gateway’s limits\n3. Write the page in the docs\n4. Watch the first week',
  report: null,
  approvedById: MAYA.id,
  proposedAt: hoursAgo(75),
  endedAt: null,
  spentDollars: 41.2,
  unpricedRuns: 0,
  tasks: [
    {
      id: 'task_gateway',
      title: 'Limit the gateway',
      lineId: DELIVERY_ID,
      stationId: 'station_done',
      state: 'completed',
      openPullRequests: [],
    },
    {
      id: 'task_rate_limits',
      title: 'Add rate limiting to the public API',
      lineId: DELIVERY_ID,
      stationId: 'station_spec',
      state: 'open',
      openPullRequests: [],
    },
    {
      id: 'task_limit_docs',
      title: 'Document the limits',
      lineId: DELIVERY_ID,
      stationId: 'station_backlog',
      state: 'waits',
      openPullRequests: [],
    },
  ],
  canDecide: true,
};

export const PROPOSED: GoalResponseDto = {
  ...RATE_LIMITS,
  state: 'proposed',
  approvedById: null,
  spentDollars: 0,
  tasks: [],
};

export const WANTS_MORE: GoalResponseDto = {
  ...RATE_LIMITS,
  spentDollars: 196.4,
  unpricedRuns: 2,
  wantedTerms: {
    ...RATE_LIMITS.terms,
    lineIds: [DELIVERY_ID, INCIDENTS_ID],
    budgetDollars: 300,
  },
};

export const ACHIEVED: GoalResponseDto = {
  ...RATE_LIMITS,
  state: 'achieved',
  tasks: RATE_LIMITS.tasks.map((task) => ({
    ...task,
    stationId: 'station_done',
    state: 'completed',
  })),
  endedAt: hoursAgo(1),
  report:
    '- Every public endpoint answers 429 over its limit: I called all 34\n- The limits are documented: the page is live\n- No customer hit a limit in the first week: the log has none',
};

export const goalStore = perWorld((): { goals: GoalResponseDto[] } => ({
  goals: [],
}));

export const withGoal = (goal: GoalResponseDto): void => {
  goalStore().goals = [goal];
};
