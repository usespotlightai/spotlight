import type { RequestHandler } from 'msw';

import type { GoalResponseDto } from '@/lib/api';
import { api, json, noContent, notFound } from '@/mocks/http';
import { goalStore } from '@/mocks/world/goals';
import { MAYA } from '@/mocks/world/people';

const TEAM = '/teams/:teamId/goals';

const deciding = (
  path: string,
  change: (goal: GoalResponseDto) => Partial<GoalResponseDto>,
): RequestHandler =>
  api.post(`${TEAM}/:goalId/${path}`, ({ params }) => {
    const store = goalStore();
    store.goals = store.goals.map((goal) =>
      goal.id === params.goalId ? { ...goal, ...change(goal) } : goal,
    );

    return noContent();
  });

export const goalHandlers: readonly RequestHandler[] = [
  api.get(TEAM, () => json(goalStore().goals)),

  api.get(`${TEAM}/:goalId`, ({ params }) => {
    const goal = goalStore().goals.find((each) => each.id === params.goalId);

    return goal ? json(goal) : notFound();
  }),

  deciding('approve', () => ({ state: 'active', approvedById: MAYA.id })),
  deciding('dismiss', () => ({ state: 'dismissed' })),
  deciding('terms/approve', ({ terms, wantedTerms }) => ({
    terms: wantedTerms ?? terms,
    wantedTerms: null,
  })),
  deciding('terms/dismiss', () => ({ wantedTerms: null })),
  deciding('stop', () => ({ state: 'stopped', wantedTerms: null })),
  deciding('reopen', () => ({ state: 'active', report: null })),
];
