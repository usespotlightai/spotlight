import {
  Agent,
  type AgentDefinition,
} from '@agents/domain/aggregates/agent.aggregate';
import { AgentAlreadyExistsError } from '@agents/domain/exceptions/agent-already-exists.error';
import { TeamAgentsFullError } from '@agents/domain/exceptions/team-agents-full.error';
import { AgentKey } from '@agents/domain/value-objects/agent-key.vo';
import { AgentName } from '@agents/domain/value-objects/agent-name.vo';
import { AgentPrompt } from '@agents/domain/value-objects/agent-prompt.vo';
import { AgentRole } from '@agents/domain/value-objects/agent-role.vo';
import { AgentRoster } from '@agents/domain/value-objects/agent-roster.vo';
import { MonthlyCeiling } from '@agents/domain/value-objects/monthly-ceiling.vo';
import { RoutineDefinition } from '@agents/domain/value-objects/routine-definition.vo';
import { RoutineTrigger } from '@agents/domain/value-objects/routine-trigger.vo';
import { TaskPolicy } from '@agents/domain/value-objects/task-policy.vo';
import { ToolGrant } from '@agents/domain/value-objects/tool-grant.vo';
import { JUNO, NOON } from '@agents/domain/woken-agent.fake-spec';
import { ImmutableFieldError } from '@shared-kernel/domain/exceptions/immutable-field.error';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { Effort } from '@shared-kernel/domain/value-objects/effort.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { HarnessModel } from '@shared-kernel/domain/value-objects/harness-model.vo';
import { describe, expect, it } from 'vitest';

const ADMIN = { actsOnTeam: true, isAdmin: true, isMember: false };

const CLAUDE = HarnessId.of('claude-code');
const CODEX = HarnessId.of('codex');

const MADE = { at: NOON, by: ChangeActor.spotlight(JUNO.workspaceId) };

const added = (
  name = 'Juno',
  teammates: readonly Agent[] = [],
  harnesses: readonly HarnessId[] = [CLAUDE, CODEX],
) =>
  Agent.add({
    ...MADE,
    id: AgentId.of(`agent_${teammates.length + 1}`),
    workspaceId: JUNO.workspaceId,
    teamId: JUNO.teamId,
    name: AgentName.of(name),
    role: AgentRole.of(''),
    look: null,
    harnesses,
    roster: AgentRoster.of(teammates),
    standing: ADMIN,
  });

const definition = (over: Partial<AgentDefinition> = {}): AgentDefinition => ({
  key: AgentKey.of('juno'),
  name: AgentName.of('Juno'),
  role: AgentRole.of('Fixes flaky tests'),
  look: null,
  prompt: AgentPrompt.none,
  harness: null,
  model: null,
  effort: null,
  repositories: null,
  tools: [ToolGrant.of('sentry')],
  tasks: TaskPolicy.withDefaults({}),
  monthlyCeiling: MonthlyCeiling.of(20),
  routines: [],
  ...over,
});

const declared = (
  key: string,
  teammates: readonly Agent[],
  written = definition(),
) =>
  Agent.declare({
    ...MADE,
    id: AgentId.of('agent_9'),
    workspaceId: JUNO.workspaceId,
    teamId: JUNO.teamId,
    definition: { ...written, key: AgentKey.of(key) },
    harnesses: [CLAUDE],
    roster: AgentRoster.of(teammates),
  });

const kinds = (agent: Agent) => agent.pullEvents().map((each) => each.kind);

describe('Agent', () => {
  it('stands still while it is paused, also at its ceiling', () => {
    expect(added().standing(false)).toBe('active');
    expect(added().standing(true)).toBe('at-ceiling');
    expect(added().pause(ADMIN, MADE).standing(true)).toBe('paused');
  });

  it('starts with no tools and no lines, whoever adds it', () => {
    const agent = added();

    expect(agent.tools).toEqual([]);
    expect(agent.tasks.lines).toEqual([]);
    expect(agent.monthlyCeiling.dollars).toBe(50);
    expect(agent.managedBy).toBe('app');
  });

  it('runs on what the oldest agent of its team runs on, else on the first harness the team can use', () => {
    const first = added();
    const switched = first.change({ harness: CODEX }, ADMIN, MADE);

    expect(first.harness).toBe(CLAUDE);
    expect(added('Ada', [switched]).harness).toBe(CODEX);
    expect(added('Ada', [], []).harness).toBeNull();
  });

  it('looks like no teammate', () => {
    const first = added();
    const second = added('Ada', [first]);

    expect(second.look.shape).not.toBe(first.look.shape);
    expect(second.look.color).not.toBe(first.look.color);
  });

  it('is one of ten agents at most', () => {
    const team = Array.from({ length: 10 }, () => 0).reduce<readonly Agent[]>(
      (agents) => [...agents, added('Juno', agents)],
      [],
    );

    expect(team.map((each) => each.key.value).slice(0, 3)).toEqual([
      'juno',
      'juno-2',
      'juno-3',
    ]);
    expect(() => added('Ada', team)).toThrow(TeamAgentsFullError);
  });

  it('is not declared under the key of a teammate', () => {
    expect(() => declared('juno', [added()])).toThrow(AgentAlreadyExistsError);
    expect(declared('ada', [added()]).managedBy).toBe('terraform');
  });

  it('loses its model and effort with its harness, but not for the same one', () => {
    const tuned = added().change(
      { model: HarnessModel.of('opus'), effort: Effort.of('high') },
      ADMIN,
      MADE,
    );

    expect(tuned.change({ harness: CLAUDE }, ADMIN, MADE).model?.value).toBe(
      'opus',
    );

    const switched = tuned.change({ harness: CODEX }, ADMIN, MADE);

    expect(switched.model).toBeNull();
    expect(switched.effort).toBeNull();
  });

  it('takes no model without a harness', () => {
    expect(() =>
      added('Juno', [], []).change(
        { model: HarnessModel.of('opus') },
        ADMIN,
        MADE,
      ),
    ).toThrow(/needs a harness/);
  });

  it('is granted a tool once', () => {
    const sentry = ToolGrant.of('sentry');

    expect(() =>
      added().change({ tools: [sentry, sentry] }, ADMIN, MADE),
    ).toThrow(/only once/);
  });

  it('keeps its look and harness when Terraform adopts it without them', () => {
    const agent = added();
    const adopted = agent.adopt(definition(), 0, MADE);

    expect(adopted.managedBy).toBe('terraform');
    expect(adopted.look).toBe(agent.look);
    expect(adopted.harness).toBe(agent.harness);
    expect(adopted.tools.map((each) => each.value)).toEqual(['sentry']);
    expect(kinds(adopted)).toEqual(['agent.created', 'agent.adopted']);
  });

  it('is adopted once, and changed after that', () => {
    const adopted = added().adopt(definition(), 0, MADE);

    expect(kinds(adopted.adopt(definition(), 0, MADE))).toEqual([
      'agent.created',
      'agent.adopted',
      'agent.changed',
    ]);
  });

  it('is declared with 50 routines at most, those planned in the app included', () => {
    const having = (many: number) =>
      definition({
        routines: Array.from({ length: many }, (_, at) =>
          RoutineDefinition.of({
            key: `red-${at}`,
            trigger: RoutineTrigger.event({ event: 'github.checks.failed' }),
            instruction: 'Look.',
          }),
        ),
      });
    const adopted = added().adopt(having(20), 30, MADE);

    expect(adopted.routines).toHaveLength(20);
    expect(() => adopted.adopt(having(21), 30, MADE)).toThrow(
      /must be at most 20/,
    );
    expect(adopted.adopt(having(20), 40, MADE).routines).toHaveLength(20);
    expect(() => declared('ada', [], having(51))).toThrow(/must be at most 50/);
  });

  it('keeps its key', () => {
    expect(() =>
      added().adopt(definition({ key: AgentKey.of('ada') }), 0, MADE),
    ).toThrow(ImmutableFieldError);
  });

  it('takes a harness once its team can use one, and keeps the one it has', () => {
    const agent = added('Juno', [], []);

    expect(agent.settleHarness([], MADE)).toBe(agent);

    const settled = agent.settleHarness([CODEX], MADE);

    expect(settled.harness).toBe(CODEX);
    expect(settled.settleHarness([CLAUDE], MADE)).toBe(settled);
  });

  it('says that it goes on only when it was paused', () => {
    const agent = added();

    expect(agent.resume(ADMIN, MADE)).toBe(agent);
    expect(agent.pause(ADMIN, MADE).pausedAt).toEqual(MADE.at);
    expect(agent.pause(ADMIN, MADE).resume(ADMIN, MADE).pausedAt).toBeNull();
    expect(kinds(agent.pause(ADMIN, MADE).resume(ADMIN, MADE))).toContain(
      'agent.resumed',
    );
  });
});
