import { describe, expect, it } from 'vitest';

import {
  type AgentSettingsData,
  parseCeiling,
  restText,
  toolChoices,
  toolsWith,
  withChange,
} from '@/lib/agent-settings';
import type { AgentSpendingResponseDto } from '@/lib/api';
import { partial } from '@/test/partial';

const SETTINGS = partial<AgentSettingsData>({
  name: 'Juno',
  role: 'Keeps CI green',
  avatar: { shape: 'flower', color: 'amber' },
  tasks: { lines: ['delivery'], file: 'propose', maxOpen: 5 },
});

describe('parseCeiling', () => {
  it('takes whole dollars', () => {
    expect(parseCeiling('50')).toBe(50);
  });

  it.each(['', '0', '-5', '1.5', '1e3', 'ten'])('refuses "%s"', (value) => {
    expect(parseCeiling(value)).toBeNull();
  });
});

describe('restText', () => {
  const RESTING = partial<AgentSpendingResponseDto>({
    resting: true,
    startsAgainAt: '2027-01-01T00:00:00.000Z',
  });

  it('says until when, by the month in UTC', () => {
    expect(restText(RESTING, false)).toBe(
      'Its routines and follow-ups rest until January 1. What’s left is for questions from tasks.',
    );
  });

  it('says nothing while its own work goes on', () => {
    expect(restText({ ...RESTING, resting: false }, false)).toBeNull();
  });

  it('says nothing of a paused agent, which starts nothing after that day either', () => {
    expect(restText(RESTING, true)).toBeNull();
  });
});

describe('withChange', () => {
  it('changes only what was sent', () => {
    expect(withChange(SETTINGS, { name: 'Ada' })).toEqual({
      ...SETTINGS,
      name: 'Ada',
    });
  });

  it('keeps the rest of the task settings', () => {
    const next = withChange(SETTINGS, {
      avatar: { shape: 'star', color: 'red' },
      lines: [],
    });

    expect(next.avatar).toEqual({ shape: 'star', color: 'red' });
    expect(next.tasks).toEqual({ lines: [], file: 'propose', maxOpen: 5 });
  });
});

describe('toolsWith', () => {
  it('keeps the tools an integration was narrowed to', () => {
    expect(toolsWith(['sentry.list-issues'], ['sentry', 'linear'])).toEqual([
      'sentry.list-issues',
      'linear',
    ]);
  });

  it('drops every tool of an integration that is off', () => {
    expect(toolsWith(['sentry.a', 'sentry.b', 'linear'], ['linear'])).toEqual([
      'linear',
    ]);
  });
});

describe('toolChoices', () => {
  it('still offers a tool that the team no longer has', () => {
    expect(toolChoices([], ['grafana.query'])).toEqual([
      { id: 'grafana', name: 'grafana', logo: null },
    ]);
  });
});
