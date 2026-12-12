import { selectForBriefing } from '@memory/domain/services/briefing-selection';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import type { TouchedContext } from '@memory/domain/value-objects/run-context';
import { StandingMemory } from '@memory/domain/value-objects/standing-memory.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const TEAM = TeamId.of('team_1');

const RUN: TouchedContext = {
  teamId: TEAM,
  lineId: null,
  stationId: null,
  repositories: [],
  touched: [],
};

const memory = (name: string, body = `Remember ${name}.`) =>
  StandingMemory.of({
    revisionId: MemoryRevisionId.of(`revision-${name}`),
    workspaceId: WorkspaceId.of('workspace_1'),
    setId: MemorySetId.of('set_1'),
    key: MemoryKey.parse(name),
    scope: MemoryScope.of({ teamId: TEAM }),
    body: MemoryBody.of(body),
    content: `${body}\n`,
    digest: 'a'.repeat(64),
    stoodFrom: new Date('2026-12-01T00:00:00Z'),
    stoodUntil: null,
  });

const ranked = (names: readonly string[]) =>
  names.map((name, at) => ({
    memory: memory(name),
    rank: 1 - at / 10,
    recalled: 0,
  }));

describe('selectForBriefing', () => {
  it('briefs at most eight memories, the best first, and names the rest as omitted', () => {
    const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'];
    const choice = selectForBriefing(ranked(names), RUN);

    expect(choice.briefed.map((each) => each.key.value)).toEqual(
      names.slice(0, 8),
    );
    expect(choice.omitted.map((each) => each.key.value)).toEqual(['i']);
  });

  it('counts what a briefing already holds against the same caps', () => {
    const choice = selectForBriefing(ranked(['a', 'b', 'c']), RUN, {
      count: 7,
      length: 0,
    });

    expect(choice.briefed.map((each) => each.key.value)).toEqual(['a']);

    const long = selectForBriefing(ranked(['a']), RUN, {
      count: 0,
      length: 2_995,
    });

    expect(long.briefed).toEqual([]);
  });
});
