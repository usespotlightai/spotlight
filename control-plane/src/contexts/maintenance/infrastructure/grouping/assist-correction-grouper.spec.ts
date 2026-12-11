import type {
  AssistOrder,
  AssistSessionsPort,
  AssistState,
} from '@assist/application/ports/assist-sessions.port';
import type { GroupingRequest } from '@maintenance/application/ports/correction-grouper.port';
import {
  ESTIMATED,
  reported,
} from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import { AssistCorrectionGrouper } from '@maintenance/infrastructure/grouping/assist-correction-grouper';
import type { JsonValue } from '@shared-kernel/domain/json-value';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const REQUEST: GroupingRequest = {
  workspaceId: WorkspaceId.of('ws_1'),
  taskId: TaskId.of('task_1'),
  round: 1,
  basedOnRun: RunId.of('run_1'),
  taskTitle: 'Read the timeout from settings',
  corrections: [],
  patterns: [],
};

const answering = (state: AssistState): AssistCorrectionGrouper => {
  const sessions: AssistSessionsPort = { request: async () => state };
  return new AssistCorrectionGrouper(sessions);
};

describe('grouping corrections in an assist session', () => {
  it('charges a failed session the cost it reported', async () => {
    const grouping = await answering({
      status: 'failed',
      reason: 'run-failed',
      usage: {
        inputTokens: 10,
        outputTokens: 5,
        cost: { amount: 0.02, currency: 'USD' },
      },
    }).group(REQUEST);

    expect(grouping).toEqual({
      status: 'failed',
      reason: 'run-failed',
      charge: reported({ amount: 0.02, currency: 'USD' }),
    });
  });

  it('charges a session with usage but no price as unpriced', async () => {
    const grouping = await answering({
      status: 'failed',
      reason: 'run-failed',
      usage: { inputTokens: 10, outputTokens: 5, cost: null },
    }).group(REQUEST);

    expect(grouping).toMatchObject({ charge: reported(null) });
  });

  it('charges the estimate for a session that reported no usage', async () => {
    const grouping = await answering({
      status: 'failed',
      reason: 'run-failed',
      usage: null,
    }).group(REQUEST);

    expect(grouping).toMatchObject({ charge: ESTIMATED });
  });

  const ASKED: GroupingRequest = {
    ...REQUEST,
    corrections: [
      {
        id: 'corr_1',
        source: 'review-comment',
        text: 'Say "error: incident 999 not found" and use one usage line',
        place: 'acme/cli/src/show.ts:12-14',
        commits: null,
        outside: null,
      },
      {
        id: 'corr_2',
        source: 'agent-review',
        text: 'The branch does not merge into its base',
        place: null,
        commits: null,
        outside: null,
      },
    ],
    patterns: [
      {
        key: 'vague-not-found-error-message',
        summary: 'The agent returns a bare "not found"',
        type: 'codebase',
        concerns: 'change',
        examples: [
          {
            source: 'review-comment',
            text: 'A bare "not found" does not say what was missing',
            place: 'acme/api',
          },
        ],
      },
      {
        key: 'cli-error-messages-inconsistent-with-sibling-commands',
        summary: 'The CLI error wording differs from its sibling commands',
        type: 'codebase',
        concerns: 'change',
        examples: [],
      },
    ],
  };

  const submitted = (result: JsonValue): AssistState => ({
    status: 'submitted',
    result,
    usage: null,
    model: 'claude-code',
  });

  it('counts a correction toward every mistake it names, and folds known patterns named as the same mistake', async () => {
    const grouping = await answering(
      submitted({
        corrections: [
          {
            id: 'corr_1',
            patterns: [
              {
                key: 'vague-not-found-error-message',
                summary: 'The agent returns a bare "not found"',
                type: 'codebase',
                concerns: 'change',
              },
              {
                key: 'pr-title-off-convention',
                summary: 'The pull request title leaves out the area',
                type: 'station',
                concerns: 'pull-request',
              },
              {
                key: 'Not A Key',
                summary: 'Dropped',
                type: 'codebase',
                concerns: 'change',
              },
            ],
          },
          { id: 'corr_2', patterns: [] },
          { id: 'corr_unasked', patterns: [] },
        ],
        same_mistakes: [
          {
            key: 'cli-error-messages-inconsistent-with-sibling-commands',
            into: 'vague-not-found-error-message',
          },
          { key: 'unknown-pattern', into: 'vague-not-found-error-message' },
          {
            key: 'vague-not-found-error-message',
            into: 'vague-not-found-error-message',
          },
        ],
      }),
    ).group(ASKED);

    expect(grouping).toEqual({
      status: 'grouped',
      classifications: new Map([
        [
          'corr_1',
          {
            verdict: 'pattern',
            patterns: [
              {
                key: 'vague-not-found-error-message',
                summary: 'The agent returns a bare "not found"',
                type: 'codebase',
                concerns: 'change',
              },
              {
                key: 'pr-title-off-convention',
                summary: 'The pull request title leaves out the area',
                type: 'station',
                concerns: 'pull-request',
              },
            ],
          },
        ],
        ['corr_2', { verdict: 'none' }],
      ]),
      sameMistakes: [
        {
          key: 'cli-error-messages-inconsistent-with-sibling-commands',
          into: 'vague-not-found-error-message',
          why: null,
        },
      ],
      charge: ESTIMATED,
    });
  });

  it('shows the grouping examples of each known pattern', async () => {
    const orders: AssistOrder[] = [];
    const sessions: AssistSessionsPort = {
      request: async (order) => {
        orders.push(order);
        return { status: 'waiting', since: new Date() };
      },
    };

    await new AssistCorrectionGrouper(sessions).group(ASKED);

    expect(orders[0]?.files['corrections.json']).toContain(
      JSON.stringify(ASKED.patterns[0]?.examples, null, 2)
        .split('\n')
        .join('\n      '),
    );
  });
});
