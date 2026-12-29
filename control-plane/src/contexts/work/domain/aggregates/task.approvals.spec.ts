import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskActedOn } from '@work/domain/events/task-acted-on.event';
import { TaskAnswered } from '@work/domain/events/task-answered.event';
import { InvalidTaskTransitionError } from '@work/domain/exceptions/invalid-task-transition.error';
import { RunAwaitsDecisionError } from '@work/domain/exceptions/run-awaits-decision.error';
import { TeamMembershipRequiredError } from '@work/domain/exceptions/team-membership-required.error';
import { UnknownTaskError } from '@work/domain/exceptions/unknown-task.error';
import type { ApprovalCheck } from '@work/domain/value-objects/approval-check';
import { ApprovalIntent } from '@work/domain/value-objects/approval-intent.vo';
import { ApprovalNeeded } from '@work/domain/value-objects/approval-needed.vo';
import { ApprovalSubject } from '@work/domain/value-objects/approval-subject.vo';
import { CalledTool } from '@work/domain/value-objects/called-tool.vo';
import { HarnessPermission } from '@work/domain/value-objects/harness-permission.vo';
import {
  lineMapOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { everybodyActs } from '@work/domain/value-objects/team-actors.fake-spec';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { ToolCall } from '@work/domain/value-objects/tool-call.vo';
import { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-09-18T10:00:00.000Z');
const RUN = RunId.of('run_1');
const IMPLEMENTATION = StationId.of('station_implementation');
const REVIEW = StationId.of('station_review');

const station = (
  id: StationId,
  key: string,
  position: number,
  kind: 'backlog' | 'work' | 'completed' = 'work',
) =>
  stationOf({
    id,
    key: StationKey.of(key),
    name: StationName.of(key),
    position,
    color: '#a3a8b0',
    kind,
  });

const line = lineMapOf({
  id: LineId.of('line_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  key: LineKey.of('delivery'),
  name: LineName.of('Delivery'),
  stations: [
    station(StationId.of('station_backlog'), 'backlog', 0, 'backlog'),
    station(IMPLEMENTATION, 'implementation', 1),
    station(REVIEW, 'code-review', 2),
    station(StationId.of('station_completed'), 'completed', 3, 'completed'),
  ],
});

const NEEDED = ApprovalNeeded.of('linear.comment', 'It posts publicly.');
const CALL = ApprovalSubject.toolCall(
  ToolCall.of(
    Tool.of('linear.comment'),
    ToolInputs.of({ issue: 'ENG-12', body: 'Fixed.' }),
  ),
);

const asking = (body = 'Approve linear.comment?') => ({
  line: null,
  body: TaskNoteBody.of(body),
  at: NOW,
  voice: Voice.station(RUN),
});

const person = (body: string, who = 'user_1') => ({
  line: null,
  body: TaskNoteBody.of(body),
  at: NOW,
  voice: Voice.person(UserId.of(who)),
});

const MEMBER = TeamStanding.of({
  seesTeam: true,
  actsOnTeam: true,
  memberOfTeam: true,
});

const member = (who = 'user_1') => ({
  person: UserId.of(who),
  team: MEMBER,
  actors: everybodyActs,
});

const runningAt = (task: Task, at: StationId = task.stationId): Task =>
  Task.rehydrate({ ...task, stationId: at, currentRunId: RUN });

const working = () =>
  runningAt(
    Task.add({
      line,
      at: IMPLEMENTATION,
      title: TaskTitle.of('Tell the reporter'),
      rank: TaskRank.of('i'),
      now: NOW,
      newId: () => 'task_1',
    }),
  );

const clear = (task: Task, call: ApprovalSubject = CALL) =>
  task.clearFor(call, NEEDED, asking(), RUN, null);

const askedOnce = () => {
  const asked = clear(working()).task;
  const at = asked.approvalFor(CALL)?.at;

  if (!at) {
    throw new Error('nothing was asked');
  }

  return { asked, at };
};

const decided = (
  decision: 'approved' | 'dismissed',
  words = decision === 'approved' ? 'Approved.' : 'Dismissed.',
) => {
  const { asked, at } = askedOnce();

  return { task: asked.answerAs(member(), at, person(words), decision), at };
};

const kindOf = (check: ApprovalCheck) => check.kind;

describe('clearing a tool call that needs approval', () => {
  it('asks the person, at the station the run is at, the run keeping the task while it waits', () => {
    const { task, check } = clear(working());
    const current = task.approvalFor(CALL);

    expect(kindOf(check)).toBe('pending');
    expect(current?.approval.open).toBe(true);
    expect(current?.approval.at?.equals(IMPLEMENTATION)).toBe(true);
    expect(task.awaitingReview).toBe(true);
    expect(task.hasCurrentRun(RUN)).toBe(true);
    expect(task.working).toBe(false);
  });

  it('asks nothing more while an answer from a person is still pending, so the run waits for it', () => {
    const { asked } = askedOnce();
    const other = ApprovalSubject.toolCall(
      ToolCall.of(Tool.of('linear.close'), ToolInputs.of({ issue: 'ENG-12' })),
    );

    const again = clear(asked, other);

    expect(kindOf(again.check)).toBe('pending');
    expect(again.task.notes).toHaveLength(asked.notes.length);
  });

  it('keeps the first intent of the agent while an answer from a person is still pending', () => {
    const asked = working().clearFor(
      CALL,
      NEEDED,
      asking(),
      RUN,
      ApprovalIntent.from('post the fix on ENG-12'),
    ).task;

    const again = asked.clearFor(
      CALL,
      NEEDED,
      asking(),
      RUN,
      ApprovalIntent.from('post something else'),
    ).task;

    expect(again.approvalFor(CALL)?.approval.intent?.value).toBe(
      'post the fix on ENG-12',
    );
  });

  it('claims a grant as it grants it, so a second call finds nothing to use', () => {
    const { task } = decided('approved');
    const first = clear(runningAt(task));
    const second = clear(runningAt(first.task));

    expect(kindOf(first.check)).toBe('approved');
    expect(first.task.approvalFor(CALL)?.approval.spent).toBe(true);
    expect(kindOf(second.check)).toBe('pending');
  });

  it('hands a claimed grant back, so a call that failed can be tried again', () => {
    const { task, at } = decided('approved');
    const claimed = clear(runningAt(task)).task;

    expect(claimed.pullEvents()).toContainEqual(
      expect.objectContaining({ kind: 'task.approval-claimed', at }),
    );

    const handedBack = claimed.returnApproval(at);

    expect(handedBack.pullEvents()).toContainEqual(
      expect.objectContaining({ kind: 'task.approval-returned', at }),
    );

    const returned = runningAt(handedBack);

    expect(returned.approvalFor(CALL)?.approval.grants).toBe(true);
    expect(kindOf(clear(returned).check)).toBe('approved');
  });

  it('dismisses a dismissed call with the person’s own reason, and asks nothing', () => {
    const { task } = decided('dismissed', 'Not before the release.');
    const { task: after, check } = clear(runningAt(task));

    expect(check).toEqual({
      kind: 'dismissed',
      reason: 'Not before the release.',
    });
    expect(after.notes).toHaveLength(task.notes.length);
  });

  it('asks again at another station, where a grant from the last one does not apply', () => {
    const { task } = decided('approved');

    expect(kindOf(clear(runningAt(task, REVIEW)).check)).toBe('pending');
  });

  it('asks again at another station, where a rejection from the last one does not apply', () => {
    const { task } = decided('dismissed');

    expect(kindOf(clear(runningAt(task, REVIEW)).check)).toBe('pending');
  });

  it('asks again where the call would send something else', () => {
    const { task } = decided('approved');
    const other = ApprovalSubject.toolCall(
      ToolCall.of(
        Tool.of('linear.comment'),
        ToolInputs.of({ issue: 'ENG-12', body: 'Something else.' }),
      ),
    );

    expect(kindOf(clear(runningAt(task), other).check)).toBe('pending');
  });

  it('keeps a harness permission and a tool named like it apart, each way', () => {
    const permission = ApprovalSubject.harnessPermission(
      HarnessPermission.asked({
        harness: HarnessId.of('claude-code'),
        kind: 'execute',
        title: 'git push',
        input: undefined,
        tool: null,
      }),
    );
    const lookalike = ApprovalSubject.toolCall(
      ToolCall.of(
        Tool.of('claude-code.execute'),
        ToolInputs.of({ title: 'git push' }),
      ),
    );
    const grantedFor = (subject: ApprovalSubject) => {
      const asked = clear(working(), subject).task;
      const at = asked.approvalFor(subject)?.at;

      if (!at) {
        throw new Error('nothing was asked');
      }

      return runningAt(
        asked.answerAs(member(), at, person('Go ahead.'), 'approved'),
      );
    };

    expect(grantedFor(permission).approvalFor(lookalike)).toBeNull();
    expect(kindOf(clear(grantedFor(permission), lookalike).check)).toBe(
      'pending',
    );
    expect(grantedFor(lookalike).approvalFor(permission)).toBeNull();
    expect(kindOf(clear(grantedFor(lookalike), permission).check)).toBe(
      'pending',
    );
    expect(kindOf(clear(grantedFor(permission), permission).check)).toBe(
      'approved',
    );
  });

  it('rejects a run that is not the current run of the task', () => {
    const { task } = decided('approved');

    expect(() => clear(task.leaveRun(RUN, NOW))).toThrow(
      'Only the run working task task_1',
    );
  });
});

describe('deciding an approval', () => {
  it('clears no call of the run whose outcome Spotlight did not learn, as a decision answers only its approval (R11-P2-96)', () => {
    const { task } = decided('approved');

    expect(
      task.pullEvents().find((each) => each instanceof TaskAnswered)
        ?.unknownOutcomeCutoff,
    ).toBeNull();
  });

  it('records who decided, when, and the reason they gave', () => {
    const { task } = decided('dismissed', 'Not before the release.');
    const approval = task.approvalFor(CALL)?.approval;

    expect(approval?.status).toBe('dismissed');
    expect(approval?.decided?.by.value).toBe('user_1');
    expect(approval?.decided?.at).toEqual(NOW);
    expect(approval?.decided?.reason).toBe('Not before the release.');
  });

  it('marks the person’s answer as a decision, from the aggregate itself', () => {
    const { task } = decided('approved');

    expect(task.notes[task.notes.length - 1]?.form).toBe('decision');
  });

  it('rejects a second decision as a conflict, not a fault', () => {
    const { task, at } = decided('approved');

    expect(() =>
      task.answerAs(member(), at, person('Dismissed.'), 'dismissed'),
    ).toThrow(expect.objectContaining({ kind: 'conflict' }));
  });

  it('lets only the person it was asked of approve it, and anyone dismiss it', () => {
    const BOB = UserId.of('user_bob');
    const askedOfTheTeam = clear(working()).task;
    const alice = ApprovalNeeded.of(
      'linear.comment',
      'Alice wants to approve each call made with their Linear connection.',
      UserId.of('user_alice'),
    );
    const asked = working()
      .clearFor(CALL, alice, asking(), RUN, null)
      .task.assign(BOB, TeamMembers.of([BOB]));
    const at = asked.approvalFor(CALL)?.at;

    expect(askedOfTheTeam.approvalFor(CALL)?.approval.askedOf).toBeNull();
    expect(at && asked.approvalFor(CALL)?.approval.askedOf?.value).toBe(
      'user_alice',
    );
    if (!at) {
      throw new Error('nothing was asked');
    }

    expect(() =>
      asked.answerAs(
        member('user_bob'),
        at,
        person('Approved.', 'user_bob'),
        'approved',
      ),
    ).toThrow(expect.objectContaining({ kind: 'conflict' }));
    expect(
      asked
        .answerAs(
          member('user_alice'),
          at,
          person('Approved.', 'user_alice'),
          'approved',
        )
        .approvalFor(CALL)?.approval.status,
    ).toBe('approved');
    expect(
      asked
        .answerAs(
          member('user_bob'),
          at,
          person('Not now.', 'user_bob'),
          'dismissed',
        )
        .approvalFor(CALL)?.approval.status,
    ).toBe('dismissed');
  });

  it('puts a call asked of one person to that person', () => {
    const alice = ApprovalNeeded.of(
      'linear.comment',
      'Alice wants to approve each call made with their Linear connection.',
      UserId.of('user_alice'),
    );

    const asked = working().clearFor(CALL, alice, asking(), RUN, null).task;

    expect(asked.assignee?.value).toBe('user_alice');
    expect(clear(working()).task.assignee).toEqual(working().assignee);
  });

  it('spends a grant on a call asked of one person only where that person granted it', () => {
    const { task } = decided('approved');
    const alice = ApprovalNeeded.of(
      'linear.comment',
      'Alice wants to approve each call made with their Linear connection.',
      UserId.of('user_alice'),
    );
    const user1 = ApprovalNeeded.of(
      'linear.comment',
      'It posts publicly.',
      UserId.of('user_1'),
    );
    const running = runningAt(task);

    const reasked = running.clearFor(CALL, alice, asking(), RUN, null);
    expect(reasked.check.kind).toBe('pending');
    expect(reasked.task.approvalFor(CALL)?.approval.askedOf?.value).toBe(
      'user_alice',
    );
    expect(running.clearFor(CALL, user1, asking(), RUN, null).check.kind).toBe(
      'approved',
    );
  });

  it('rejects a decision nobody can be named for', () => {
    const { asked, at } = askedOnce();

    expect(() =>
      asked.answerAs(
        member(),
        at,
        {
          line: null,
          body: TaskNoteBody.of('yes'),
          at: NOW,
          voice: Voice.world(),
        },
        'approved',
      ),
    ).toThrow(expect.objectContaining({ kind: 'conflict' }));
  });

  it('names the tool it decided on in the act it records, and its server when it is one', () => {
    const dismissedTool = (subject: ApprovalSubject) => {
      const asked = clear(working(), subject).task;
      const at = asked.approvalFor(subject)?.at;

      if (!at) {
        throw new Error('nothing was asked');
      }

      return asked
        .answerAs(member(), at, person('Dismissed.'), 'dismissed')
        .pullEvents()
        .find((each): each is TaskActedOn => each instanceof TaskActedOn)?.tool;
    };
    const permission = (title: string, tool: CalledTool | null) =>
      ApprovalSubject.harnessPermission(
        HarnessPermission.asked({
          harness: HarnessId.of('claude-code'),
          kind: 'other',
          title,
          input: undefined,
          tool,
        }),
      );

    expect(dismissedTool(CALL)).toEqual({
      tool: 'linear.comment',
      server: null,
    });
    expect(
      dismissedTool(
        permission(
          'mcp__sentry__resolve_issue',
          CalledTool.of({ server: 'sentry', tool: 'resolve_issue' }),
        ),
      ),
    ).toEqual({ tool: 'resolve_issue', server: 'sentry' });
    expect(dismissedTool(permission('rm -rf build', null))).toEqual({
      tool: 'claude-code other',
      server: null,
    });
  });

  it('names no tool on words that decide nothing', () => {
    const { asked, at } = askedOnce();
    const acted = asked
      .answerAs(member(), at, person('Mention the ticket.'))
      .pullEvents()
      .find((each): each is TaskActedOn => each instanceof TaskActedOn);

    expect(acted?.action).toBe('answered');
    expect(acted?.tool).toBeNull();
  });

  it('records approving or dismissing as the act of a person', () => {
    const decidedAs = (decision: 'approved' | 'dismissed') => {
      const { asked, at } = askedOnce();

      return asked
        .answerAs(member(), at, person('Decided.'), decision)
        .pullEvents()
        .find((each): each is TaskActedOn => each instanceof TaskActedOn);
    };

    expect(decidedAs('approved')).toMatchObject({
      action: 'approved',
    });
    expect(decidedAs('dismissed')).toMatchObject({
      action: 'dismissed',
    });
  });

  it('takes words alone without deciding anything', () => {
    const { asked, at } = askedOnce();
    const answered = asked.answerAs(
      member(),
      at,
      person('Mention the ticket.'),
    );

    expect(answered.approvalFor(CALL)?.approval.open).toBe(true);
  });
});

describe('approving a tool call with changes', () => {
  const edited = (edits: Readonly<Record<string, string>>) => {
    const { asked, at } = askedOnce();

    return runningAt(
      asked.answerAs(member(), at, person('Approved.'), 'approved', edits),
    );
  };
  const EDITED = ApprovalSubject.toolCall(
    ToolCall.of(
      Tool.of('linear.comment'),
      ToolInputs.of({ issue: 'ENG-12', body: 'Fixed in #41.' }),
    ),
  );

  it('grants the call as requested, to run with the person’s inputs instead', () => {
    const { check } = clear(edited({ issue: 'ENG-12', body: 'Fixed in #41.' }));

    expect(check.kind === 'approved' && check.edited?.values).toEqual({
      issue: 'ENG-12',
      body: 'Fixed in #41.',
    });
  });

  it('grants it too where the agent calls with the inputs the person chose', () => {
    const { check } = clear(
      edited({ issue: 'ENG-12', body: 'Fixed in #41.' }),
      EDITED,
    );

    expect(kindOf(check)).toBe('approved');
  });

  it('records nothing changed where the person left every input as it was', () => {
    const task = edited({ issue: 'ENG-12', body: 'Fixed.' });
    const { check } = clear(task);

    expect(task.approvalFor(CALL)?.approval.edited).toBeNull();
    expect(check.kind === 'approved' && check.edited).toBeNull();
  });

  it('types each change as the input it replaces', () => {
    const asked = ApprovalSubject.toolCall(
      ToolCall.of(
        Tool.of('queue.drain'),
        ToolInputs.of({ queue: 'retries', limit: 500, dry: true }),
      ),
    );
    const task = clear(working(), asked).task;
    const at = task.approvalFor(asked)?.at;

    if (!at) {
      throw new Error('nothing was asked');
    }

    const granted = runningAt(
      task.answerAs(member(), at, person('Approved.'), 'approved', {
        queue: 'retries',
        limit: '100',
        dry: 'false',
      }),
    );
    const { check } = clear(granted, asked);

    expect(check.kind === 'approved' && check.edited?.values).toEqual({
      queue: 'retries',
      limit: 100,
      dry: false,
    });
  });

  it('rejects changes that name other inputs than it was called with', () => {
    const { asked, at } = askedOnce();

    expect(() =>
      asked.answerAs(member(), at, person('Approved.'), 'approved', {
        body: 'Hi.',
      }),
    ).toThrow(expect.objectContaining({ kind: 'conflict' }));
    expect(() =>
      asked.answerAs(member(), at, person('Approved.'), 'approved', {
        issue: 'ENG-12',
        body: 'Hi.',
        title: 'Extra',
      }),
    ).toThrow(expect.objectContaining({ kind: 'conflict' }));
  });

  it('rejects an input left blank, which would run with something else', () => {
    const { asked, at } = askedOnce();

    expect(() =>
      asked.answerAs(member(), at, person('Approved.'), 'approved', {
        issue: 'ENG-12',
        body: '  ',
      }),
    ).toThrow(expect.objectContaining({ kind: 'conflict' }));
  });

  it('rejects a change that is not a value of the kind of the input', () => {
    const asked = ApprovalSubject.toolCall(
      ToolCall.of(Tool.of('queue.drain'), ToolInputs.of({ limit: 500 })),
    );
    const task = clear(working(), asked).task;
    const at = task.approvalFor(asked)?.at;

    if (!at) {
      throw new Error('nothing was asked');
    }

    expect(() =>
      task.answerAs(member(), at, person('Approved.'), 'approved', {
        limit: 'lots',
      }),
    ).toThrow(expect.objectContaining({ kind: 'conflict' }));
  });

  it('rejects changes to a dismissed request, or to words that decide nothing', () => {
    const { asked, at } = askedOnce();
    const edits = { issue: 'ENG-12', body: 'Hi.' };

    expect(() =>
      asked.answerAs(member(), at, person('Dismissed.'), 'dismissed', edits),
    ).toThrow(expect.objectContaining({ kind: 'conflict' }));
    expect(() =>
      asked.answerAs(member(), at, person('Hmm.'), null, edits),
    ).toThrow(expect.objectContaining({ kind: 'conflict' }));
  });

  it('rejects changes to what a harness asked, which only takes a yes or a no', () => {
    const permission = ApprovalSubject.harnessPermission(
      HarnessPermission.asked({
        harness: HarnessId.of('claude-code'),
        kind: 'execute',
        title: 'kubectl logs api',
        input: undefined,
        tool: null,
      }),
    );
    const task = clear(working(), permission).task;
    const at = task.approvalFor(permission)?.at;

    if (!at) {
      throw new Error('nothing was asked');
    }

    expect(() =>
      task.answerAs(member(), at, person('Approved.'), 'approved', {
        title: 'kubectl logs web',
      }),
    ).toThrow(expect.objectContaining({ kind: 'conflict' }));
  });
});

describe('an approval asked of a person by name', () => {
  const ALICE = UserId.of('user_alice');
  const standing = (acts: boolean, member: boolean, sees = true) =>
    TeamStanding.of({ seesTeam: sees, actsOnTeam: acts, memberOfTeam: member });
  const askedOfAlice = () => {
    const asked = working().clearFor(
      CALL,
      ApprovalNeeded.of('linear.comment', 'It posts publicly.', ALICE),
      asking(),
      RUN,
      null,
    ).task;
    const at = asked.approvalFor(CALL)?.at;

    if (!at) {
      throw new Error('nothing was asked');
    }

    return { asked, at };
  };
  const approvedAs = (team: TeamStanding) => {
    const { asked, at } = askedOfAlice();

    return asked.answerAs(
      { person: ALICE, team, actors: everybodyActs },
      at,
      person('Approved.', 'user_alice'),
      'approved',
    );
  };

  it('is approved by Alice as a member of the team, and as a workspace admin off the team', () => {
    for (const team of [standing(true, true), standing(true, false)]) {
      expect(approvedAs(team).approvalFor(CALL)?.approval.status).toBe(
        'approved',
      );
    }
  });

  it('is not approved by Alice once she only sees the team', () => {
    expect(() => approvedAs(standing(false, false))).toThrow(
      TeamMembershipRequiredError,
    );
  });

  it('is not approved by Alice once she is outside the workspace', () => {
    expect(() => approvedAs(standing(false, false, false))).toThrow(
      UnknownTaskError,
    );
  });

  it('is not approved in the voice of another person', () => {
    const { asked, at } = askedOfAlice();

    expect(() =>
      asked.answerAs(
        { person: ALICE, team: standing(true, true), actors: everybodyActs },
        at,
        person('Approved.', 'user_bob'),
        'approved',
      ),
    ).toThrow(InvalidTaskTransitionError);
  });
});

describe('a message to a task whose run waits on an approval', () => {
  it('is refused, naming the run, because only a decision answers an approval (R8-7)', () => {
    const { asked } = askedOnce();

    expect(() =>
      asked.receiveMessage(null, person('Go ahead.'), null, member()),
    ).toThrow(RunAwaitsDecisionError);
    expect(() =>
      asked.receiveMessage(null, person('Go ahead.'), null, member()),
    ).toThrow(/run_1/);
  });
});

describe('telling the agent what a person decided (R11-I-24)', () => {
  const heard = (decision: 'approved' | 'dismissed', words?: string) => {
    const { task } = decided(decision, words);

    return {
      pending: task.pendingFor(RUN).map((note) => task.tells(note, line).value),
      briefed: task.briefedOn(line).notes.slice(-1)[0]?.body,
      written: task.notes.slice(-1)[0]?.body.value,
    };
  };

  it('says it was dismissed before the reason, and keeps the person’s own words', () => {
    const told = 'Dismissed.\n\nThe report is still late.';

    expect(heard('dismissed', 'The report is still late.')).toEqual({
      pending: [told],
      briefed: told,
      written: 'The report is still late.',
    });
  });

  it('tells each of two requests with its own decision', () => {
    const { task } = decided('dismissed', 'Use another issue.');
    const other = ApprovalSubject.toolCall(
      ToolCall.of(Tool.of('linear.close'), ToolInputs.of({ issue: 'ENG-13' })),
    );
    const again = clear(task, other).task;
    const at = again.pendingConversation?.from;

    if (!at) {
      throw new Error('nothing was asked');
    }

    const both = again.answerAs(
      member(),
      at,
      person('Yes, that one.'),
      'approved',
    );
    const told = both.briefedOn(line).notes.map((each) => each.body);

    expect(told).toContain('Dismissed.\n\nUse another issue.');
    expect(told).toContain('Approved.\n\nYes, that one.');
  });

  it('says it was approved before a comment', () => {
    expect(heard('approved', 'Mention the PR.').pending).toEqual([
      'Approved.\n\nMention the PR.',
    ]);
  });

  it('says it once where the person gave no words', () => {
    expect(heard('approved').pending).toEqual(['Approved.']);
    expect(heard('dismissed').pending).toEqual(['Dismissed.']);
  });
});
