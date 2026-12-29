import { AgentRights } from '@agents/domain/services/agent-rights';
import { describe, expect, it } from 'vitest';

const OUTSIDER = { actsOnTeam: false, isAdmin: false, isMember: false };
const MEMBER = { actsOnTeam: true, isAdmin: false, isMember: true };
const ADMIN = { actsOnTeam: true, isAdmin: true, isMember: false };

describe('AgentRights', () => {
  it('lets everybody who acts on its team keep its routines', () => {
    for (const each of [MEMBER, ADMIN]) {
      expect(() => AgentRights.assertKeepsRoutines(each)).not.toThrow();
    }

    expect(() => AgentRights.assertKeepsRoutines(OUTSIDER)).toThrow(
      /Only members of its team/,
    );
  });

  it('shares its notebook only with members of its team', () => {
    expect(() => AgentRights.assertSharesNotebook(MEMBER)).not.toThrow();

    for (const each of [ADMIN, OUTSIDER]) {
      expect(() => AgentRights.assertSharesNotebook(each)).toThrow(/notebook/);
    }
  });
});
