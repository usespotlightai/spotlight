import { describe, expect, it } from 'vitest';

import { decisionGroups, type DockedDecision } from '@/lib/decision-tray';

const decision = (id: string, groupId: string): DockedDecision => ({
  id,
  kind: 'Proposal',
  label: id,
  groupId,
  group: 'Proposals',
  content: null,
});

describe('decisionGroups', () => {
  it('keeps two groups apart that have the same name', () => {
    const groups = decisionGroups([
      decision('one', 'tasks'),
      decision('two', 'memories'),
      decision('three', 'tasks'),
    ]);

    expect(groups.map((group) => group.map((each) => each.id))).toEqual([
      ['one', 'three'],
      ['two'],
    ]);
  });
});
