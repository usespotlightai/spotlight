import { describe, expect, it } from 'vitest';

import {
  durationWords,
  type SearchPolicy,
  searchCost,
  searchPolicyNote,
} from '@/lib/search-policy';

const POLICY: SearchPolicy = {
  enabled: true,
  monthlyCeiling: 50,
  canaryMonthlyCeiling: 40,
  currency: 'USD',
  ceiling: 10,
  period: '7d',
  onAlert: true,
  cooldown: '3d',
  requestsPerDay: 3,
  catastropheMargin: 0.25,
  gateTasks: 6,
  gateWaitDays: 21,
  keep: [],
  agent: null,
  iterations: null,
  repeats: null,
  objective: null,
};

describe('durationWords', () => {
  it('spells out minutes, hours and days', () => {
    expect(durationWords('90m')).toBe('90 minutes');
    expect(durationWords('1h')).toBe('1 hour');
    expect(durationWords('7d')).toBe('7 days');
  });

  it('keeps text it cannot read as written', () => {
    expect(durationWords('P7D')).toBe('P7D');
  });
});

describe('searchCost', () => {
  it('says the most one search can spend', () => {
    expect(searchCost(POLICY)).toBe('Up to $10 a search');
  });

  it('says Spotlight sizes each search when the line leaves the ceiling out', () => {
    expect(searchCost({ ...POLICY, ceiling: null })).toBe(
      'Sized to each search’s plan',
    );
  });
});

describe('searchPolicyNote', () => {
  it('says what Spotlight picks where the station leaves it out', () => {
    expect(searchPolicyNote(POLICY).rows).toEqual([
      ['Line ceiling', '$50 a month'],
      ['After an alert', 'Starts a search'],
      ['Cooldown', '3 days'],
      ['Agent', 'Spotlight picks'],
      ['Iterations', 'Spotlight picks'],
      ['Repeats', 'Spotlight picks'],
      ['Objective', 'Station health picks'],
    ]);
  });

  it('says when Spotlight sizes the line ceiling', () => {
    expect(
      searchPolicyNote({ ...POLICY, monthlyCeiling: null }).rows,
    ).toContainEqual(['Line ceiling', 'Sized from the line’s live spend']);
  });

  it('names the fields a search keeps, and says nothing when it keeps none', () => {
    expect(
      searchPolicyNote({ ...POLICY, keep: ['harness', 'model'] }).rows,
    ).toContainEqual(['Keeps unchanged', 'harness, model']);
  });

  it('leaves the title to its card', () => {
    expect(searchPolicyNote(POLICY).title).toBeUndefined();
  });

  it('names what the station sets', () => {
    expect(
      searchPolicyNote({
        ...POLICY,
        onAlert: false,
        agent: { harness: 'claude-code', model: null, effort: 'high' },
        iterations: 4,
        repeats: 2,
        objective: 'cost',
      }).rows,
    ).toEqual([
      ['Line ceiling', '$50 a month'],
      ['After an alert', 'Doesn’t start a search'],
      ['Cooldown', '3 days'],
      ['Agent', 'claude-code, high'],
      ['Iterations', '4'],
      ['Repeats', '2'],
      ['Objective', 'Same success rate at lower cost'],
    ]);
  });
});
