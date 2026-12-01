import {
  TOOL_USE_RETENTION_MS,
  toolsUsedBy,
  toolUsesKeptSince,
} from '@work/domain/services/tool-use-retention';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-01T12:00:00.000Z');

const KEPT_SINCE = new Date(NOW.getTime() - TOOL_USE_RETENTION_MS);

describe('the tools a run used', () => {
  it('keeps tool uses for 7 days', () => {
    expect(toolUsesKeptSince(NOW)).toEqual(
      new Date('2026-11-24T12:00:00.000Z'),
    );
  });

  it('names the configured tools the run used, in config order, and no tool it was not configured with', () => {
    expect(
      toolsUsedBy({
        orderedAt: KEPT_SINCE,
        tools: ['open-tasks', 'checks', 'pull-request'],
        used: ['pull-request', 'open-tasks', 'linear.comment'],
        now: NOW,
      }),
    ).toEqual(['open-tasks', 'pull-request']);
  });

  it('names none for a run in retention that used no tool', () => {
    expect(
      toolsUsedBy({ orderedAt: NOW, tools: ['checks'], used: [], now: NOW }),
    ).toEqual([]);
  });

  it('is not known for a run ordered before retention, as some of its tool uses can be purged', () => {
    expect(
      toolsUsedBy({
        orderedAt: new Date(KEPT_SINCE.getTime() - 1),
        tools: ['checks'],
        used: ['checks'],
        now: NOW,
      }),
    ).toBeNull();
  });
});
