import { aSurfacedPattern } from '@maintenance/domain/aggregates/pattern.fake-spec';
import { aToolCallPattern } from '@maintenance/domain/aggregates/usage-pattern.fake-spec';
import { InvalidPatternError } from '@maintenance/domain/exceptions/invalid-pattern.error';
import {
  filingKindOf,
  filingLeadOf,
  followersFiledWith,
  followersOf,
  joinedLeadFiling,
  leadFirst,
  leadOf,
  leadTaskOf,
  linkGroupOf,
  linkRouteOf,
  overlapOf,
  patternLinksOf,
  searchAskerOf,
  searchAskersFirst,
  searchesLeftAt,
  unlinkingOf,
} from '@maintenance/domain/services/pattern-links';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-02T12:00:00.000Z');

const LATER = new Date('2026-12-02T13:00:00.000Z');

const GLOSSARY_TASKS = ['task_a', 'task_b', 'task_c', 'task_d'];

const failing = (id = 'pattern_failing', tasks = GLOSSARY_TASKS) =>
  aToolCallPattern({
    id,
    detector: 'failing-tool-call',
    command: 'bash',
    tasks,
    at: NOW,
  });

const looping = (id = 'pattern_loop', tasks = GLOSSARY_TASKS, at = LATER) =>
  aToolCallPattern({ id, detector: 'retry-loop', command: 'bash', tasks, at });

const linksOf = (patterns: Parameters<typeof patternLinksOf>[0]) =>
  patternLinksOf(patterns, LATER).map((each) => ({
    id: each.pattern.id.value,
    to: each.link?.to.id.value ?? null,
    reason: each.link?.reason ?? null,
  }));

describe('linking patterns of one cause', () => {
  it('links a failing command and the retry loop on it, at the same station, by the command (R7-7)', () => {
    expect(overlapOf(failing(), looping())).toBe(
      'Same failing command, bash, on the same tasks',
    );
  });

  it('files them under the first surfaced of the two, with why in one line', () => {
    expect(linksOf([looping(), failing()])).toEqual([
      { id: 'pattern_failing', to: null, reason: null },
      {
        id: 'pattern_loop',
        to: 'pattern_failing',
        reason: 'Same failing command, bash, on the same tasks',
      },
    ]);
  });

  it('does not link the same command at another station, or on other tasks', () => {
    const elsewhere = aToolCallPattern({
      id: 'pattern_elsewhere',
      detector: 'retry-loop',
      command: 'bash',
      tasks: GLOSSARY_TASKS,
      at: NOW,
      station: 'station_terms',
    });
    const otherTasks = looping('pattern_other', ['task_x', 'task_y', 'task_z']);

    expect(overlapOf(failing(), elsewhere)).toBeNull();
    expect(overlapOf(failing(), otherTasks)).toBeNull();
  });

  it('links two patterns seen in the same runs, or on most of the same tasks', () => {
    const cat = aToolCallPattern({
      id: 'pattern_cat',
      detector: 'failing-tool-call',
      command: 'cat',
      tasks: GLOSSARY_TASKS,
      at: NOW,
    });
    const fewShared = aToolCallPattern({
      id: 'pattern_few',
      detector: 'failing-tool-call',
      command: 'ls',
      tasks: ['task_a', 'task_x', 'task_y', 'task_z'],
      at: NOW,
    });

    expect(overlapOf(failing(), cat)).toBe('Seen in the same 3 runs');
    expect(overlapOf(failing(), fewShared)).toBeNull();
  });

  it('never links two patterns of corrections: grouping compares what they say', () => {
    expect(
      overlapOf(aSurfacedPattern('one', NOW), aSurfacedPattern('two', NOW)),
    ).toBeNull();
  });

  it('never links a pattern a person unlinked, nor through a third one', () => {
    const lead = failing();
    const follower = looping().separated([lead]);
    const third = looping('pattern_third', GLOSSARY_TASKS, LATER);

    expect(linksOf([lead, follower, third])).toEqual([
      { id: 'pattern_failing', to: null, reason: null },
      { id: 'pattern_loop', to: null, reason: null },
      {
        id: 'pattern_third',
        to: 'pattern_failing',
        reason: 'Same failing command, bash, on the same tasks',
      },
    ]);
  });

  it('puts a waiting pattern into the task of a filed one, and never merges two filed tasks', () => {
    const filed = failing().filed(
      { kind: 'task', taskId: TaskId.of('fix_lint') },
      NOW,
    );
    const otherFiled = looping('pattern_loop_filed').filed(
      { kind: 'task', taskId: TaskId.of('fix_loop') },
      NOW,
    );
    const waiting = looping('pattern_waiting');

    expect(linksOf([filed, otherFiled, waiting])).toEqual([
      {
        id: 'pattern_waiting',
        to: 'pattern_failing',
        reason: 'Same failing command, bash, on the same tasks',
      },
    ]);
  });

  it('drops the link of a pattern whose evidence no longer overlaps', () => {
    const lead = failing();
    const linked = looping('pattern_moved', [
      'task_x',
      'task_y',
      'task_z',
    ]).linkedTo(lead, 'Same failing command, bash, on the same tasks', NOW);

    expect(linksOf([lead, linked])).toEqual([
      { id: 'pattern_failing', to: null, reason: null },
      { id: 'pattern_moved', to: null, reason: null },
    ]);
  });

  it('finds the lead and the followers of a link', () => {
    const lead = failing();
    const follower = looping().linkedTo(lead, 'Same command', LATER);
    const alone = looping('pattern_alone', ['task_x', 'task_y', 'task_z']);
    const line = [lead, follower, alone];

    expect(leadOf(follower, line)).toBe(lead);
    expect(leadOf(alone, line)).toBe(alone);
    expect(followersOf(lead, line)).toEqual([follower]);
  });
});

describe('linking a chain of patterns', () => {
  it('links each pattern only to a lead whose own evidence it overlaps, with why', () => {
    const lead = failing('pattern_a', ['task_a', 'task_g', 'task_h']);
    const middle = looping('pattern_b', ['task_a', 'task_d', 'task_e']);
    // Seen in two runs of the middle one, and in none of the lead's.
    const far = aToolCallPattern({
      id: 'pattern_c',
      detector: 'failing-tool-call',
      command: 'cat',
      tasks: ['task_d', 'task_e', 'task_f'],
      at: LATER,
    });

    expect(overlapOf(middle, far)).toBe('Seen in the same 2 runs');

    expect(linksOf([lead, middle, far])).toEqual([
      { id: 'pattern_a', to: null, reason: null },
      {
        id: 'pattern_b',
        to: 'pattern_a',
        reason: 'Same failing command, bash, on the same tasks',
      },
      { id: 'pattern_c', to: null, reason: null },
    ]);
  });
});

describe('filing and unlinking a link', () => {
  const FIX = TaskId.of('fix_lint');

  it('puts a waiting follower into the task its lead is filed to, and only while the lead is filed', () => {
    const lead = failing();
    const follower = looping().linkedTo(lead, 'Same command', LATER);
    const filedLead = lead.filed({ kind: 'task', taskId: FIX }, NOW);

    expect(leadTaskOf(lead)).toBeNull();
    expect(joinedLeadFiling(follower, lead, LATER)).toBe(follower);
    expect(leadTaskOf(filedLead)?.equals(FIX)).toBe(true);

    const joined = joinedLeadFiling(follower, filedLead, LATER);

    expect(joined.state).toBe('filed');
    expect(joined.fixedIn?.equals(FIX)).toBe(true);
  });

  it('files with the lead only the followers that wait and could be filed now', () => {
    const lead = failing();
    const waiting = looping().linkedTo(lead, 'Same command', LATER);
    const filed = looping('pattern_filed')
      .linkedTo(lead, 'Same command', LATER)
      .filed({ kind: 'task', taskId: TaskId.of('fix_other') }, LATER);

    expect(followersFiledWith(lead, [lead, waiting, filed], LATER)).toEqual([
      waiting,
    ]);
  });

  it('lists the patterns filed to one task with the lead first', () => {
    const lead = failing('pattern_z');
    const follower = looping('pattern_a').linkedTo(lead, 'Same command', LATER);

    expect(leadFirst([follower, lead])).toEqual([lead, follower]);
    expect(linkGroupOf(follower, [follower, lead])).toEqual([lead, follower]);
  });

  it('separates an unlinked follower from its lead, and leaves the other followers linked', () => {
    const lead = failing();
    const follower = looping().linkedTo(lead, 'Same command', LATER);
    const other = looping('pattern_other').linkedTo(
      lead,
      'Same command',
      LATER,
    );
    const { separated, others } = unlinkingOf(follower, [
      lead,
      follower,
      other,
    ]);

    expect(separated.link).toBeNull();
    expect(separated.separatedBy(lead)).toBe(true);
    expect(separated.separatedBy(other)).toBe(true);
    expect(others.map((each) => each.id.value)).toEqual(['pattern_failing']);
  });

  it('separates an unlinked lead from every follower, which lose their link to it', () => {
    const lead = failing();
    const follower = looping().linkedTo(lead, 'Same command', LATER);
    const { separated, others } = unlinkingOf(lead, [lead, follower]);

    expect(separated.separatedBy(follower)).toBe(true);
    expect(others.map((each) => [each.id.value, each.link])).toEqual([
      ['pattern_loop', null],
    ]);
  });

  it('refuses to unlink a pattern linked to none', () => {
    const alone = failing();

    expect(() => unlinkingOf(alone, [alone])).toThrow(InvalidPatternError);
  });
});

describe('linking patterns that go to a station search (R9)', () => {
  const PROMPT = 'Run the docs lint again until it passes.';

  // The R7-7 case once the prompt causes the loop: the loop goes to a station search, the failing call to a task.
  const promptLoop = (id = 'pattern_loop', tasks = GLOSSARY_TASKS) =>
    aToolCallPattern({
      id,
      detector: 'retry-loop',
      command: 'bash',
      tasks,
      at: LATER,
      promptAsks: PROMPT,
    });

  it('links a pattern about the station config with one from the code across routes, led by the station one', () => {
    const loop = promptLoop();
    const call = failing();

    expect(loop.filesTo).toBe('search');
    expect(call.filesTo).toBe('task');
    expect(linksOf([call, loop])).toEqual([
      {
        id: 'pattern_failing',
        to: 'pattern_loop',
        reason: 'Same failing command, bash, on the same tasks',
      },
      { id: 'pattern_loop', to: null, reason: null },
    ]);
  });

  it('sends the whole link to one station search, and says why in one line', () => {
    const loop = promptLoop();
    const call = failing().linkedTo(loop, 'Same command', LATER);
    const line = [loop, call];

    expect(filingKindOf(call, line)).toBe('search');
    expect(searchAskerOf(call, line)).toBe(loop);
    // A task for it is never filed under a lead that goes to a search.
    expect(filingLeadOf(call, line)).toBe(call);
    expect(linkRouteOf(call, line)).toBe(
      'One station search, since one cause is in the station config',
    );
    expect(linkRouteOf(loop, line)).toBe(
      'One station search, since one cause is in the station config',
    );
  });

  it('files a link of patterns from the code to one task, and says so', () => {
    const lead = failing();
    const follower = looping().linkedTo(lead, 'Same command', LATER);
    const line = [lead, follower];

    expect(filingKindOf(follower, line)).toBe('task');
    expect(filingLeadOf(follower, line)).toBe(lead);
    expect(linkRouteOf(follower, line)).toBe(
      'One task, since each cause is in the code',
    );
    expect(linkRouteOf(failing('pattern_alone'), [])).toBeNull();
  });

  it('files a linked pattern on its own once its lead is done, or is searched at another station', () => {
    const promptLoopAt = (id: string, station: string) =>
      aToolCallPattern({
        id,
        detector: 'retry-loop',
        command: 'bash',
        tasks: GLOSSARY_TASKS,
        at: NOW,
        station,
        promptAsks: PROMPT,
      });
    const linked = promptLoopAt('pattern_linked', 'station_build').linkedTo(
      promptLoopAt('pattern_lead', 'station_build'),
      'Same command',
      LATER,
    );
    const askerUnder = (lead: ReturnType<typeof promptLoopAt>) =>
      searchAskerOf(linked, [lead, linked]).id.value;

    expect(askerUnder(promptLoopAt('pattern_lead', 'station_build'))).toBe(
      'pattern_lead',
    );
    expect(
      askerUnder(
        promptLoopAt('pattern_lead', 'station_build').dismissed(
          UserId.of('user_ada'),
          LATER,
        ),
      ),
    ).toBe('pattern_linked');
    expect(askerUnder(promptLoopAt('pattern_lead', 'station_terms'))).toBe(
      'pattern_linked',
    );

    const lead = failing();
    const follower = looping().linkedTo(lead, 'Same command', LATER);

    expect(
      filingLeadOf(follower, [
        lead.dismissed(UserId.of('user_ada'), LATER),
        follower,
      ]),
    ).toBe(follower);
  });

  it('links two station patterns of one station into one search, and not those of two stations', () => {
    const loop = promptLoop();
    const other = aToolCallPattern({
      id: 'pattern_other_loop',
      detector: 'failing-tool-call',
      command: 'bash',
      tasks: GLOSSARY_TASKS,
      at: LATER,
      promptAsks: PROMPT,
    });
    const elsewhere = aToolCallPattern({
      id: 'pattern_elsewhere',
      detector: 'retry-loop',
      command: 'bash',
      tasks: GLOSSARY_TASKS,
      at: LATER,
      station: 'station_terms',
      promptAsks: PROMPT,
    });
    const line = [loop, other, elsewhere];
    const linked = linksOf(line);

    expect(linked.find((each) => each.id === 'pattern_elsewhere')?.to).toBe(
      null,
    );
    // One of the two at the Glossary station leads, the other follows it into its search.
    expect(
      linked
        .filter((each) => each.to !== null)
        .map((each) =>
          [each.id, each.to].sort((a, b) => String(a).localeCompare(String(b))),
        ),
    ).toEqual([['pattern_loop', 'pattern_other_loop']]);
    expect(
      linkRouteOf(loop, [
        loop,
        other.linkedTo(
          loop,
          'Same failing command, bash, on the same tasks',
          LATER,
        ),
      ]),
    ).toBe('One station search, as all are about its config');
  });

  it('puts a waiting pattern that overlaps a filed task and a running search into the search, even where the task ranks higher', () => {
    const inTask = looping(
      'pattern_a',
      [...GLOSSARY_TASKS, 'task_e'],
      NOW,
    ).filed({ kind: 'task', taskId: TaskId.of('fix_loop') }, NOW);
    const searching = promptLoop()
      .claimedForSearch(LATER)
      .filedToSearch(LATER, LATER);
    const watched = aToolCallPattern({
      id: 'pattern_watched',
      detector: 'failing-tool-call',
      command: 'bash',
      tasks: GLOSSARY_TASKS,
      at: LATER,
      surfaces: false,
    });

    expect(watched.state).toBe('watching');
    expect(inTask.rank(LATER)).toBeGreaterThan(searching.rank(LATER));
    for (const line of [
      [inTask, searching, watched],
      [searching, inTask, watched],
    ]) {
      expect(linksOf(line)).toEqual([
        {
          id: 'pattern_watched',
          to: 'pattern_loop',
          reason: 'Same failing command, bash, on the same tasks',
        },
      ]);
    }
  });

  it('puts a waiting pattern that overlaps two filed tasks into that of the higher ranked', () => {
    const filedTo = (id: string, task: string, tasks: readonly string[]) =>
      looping(id, [...tasks], NOW).filed(
        { kind: 'task', taskId: TaskId.of(task) },
        NOW,
      );
    const lower = filedTo('pattern_a', 'fix_a', GLOSSARY_TASKS);
    const higher = filedTo('pattern_b', 'fix_b', [...GLOSSARY_TASKS, 'task_e']);

    expect(higher.rank(LATER)).toBeGreaterThan(lower.rank(LATER));
    expect(linksOf([lower, higher, failing()])).toEqual([
      {
        id: 'pattern_failing',
        to: 'pattern_b',
        reason: 'Same failing command, bash, on the same tasks',
      },
    ]);
  });

  it('never puts a station pattern into a task already filed: it leads its own search', () => {
    const filed = failing().filed(
      { kind: 'task', taskId: TaskId.of('fix_lint') },
      NOW,
    );

    expect(linksOf([filed, promptLoop()])).toEqual([
      { id: 'pattern_loop', to: null, reason: null },
    ]);
  });

  it('has a waiting pattern join the search its lead asked for, and follow that search', () => {
    const asked = promptLoop().claimedForSearch(LATER);
    const searching = asked.filedToSearch(LATER, LATER);
    const call = failing().linkedTo(searching, 'Same command', LATER);

    expect(linksOf([searching, failing()])).toEqual([
      {
        id: 'pattern_failing',
        to: 'pattern_loop',
        reason: 'Same failing command, bash, on the same tasks',
      },
    ]);

    const joined = joinedLeadFiling(call, searching, LATER);

    expect(joined.state).toBe('fixing');
    expect(joined.route).toEqual({ kind: 'search' });
    expect(joined.searchAsk.equals(searching.id)).toBe(true);
    expect(joined.awaitsConfigChange).toBe(true);
  });

  it('withdraws a search only once no pattern that went to it waits for it', () => {
    const station = StationId.of('station_glossary');
    const searching = promptLoop()
      .claimedForSearch(LATER)
      .filedToSearch(LATER, LATER);
    const joined = failing().searchJoined(searching, LATER);
    const ended = searching.searchEnded('Stopped by a person.', LATER, 'team');

    expect(searchesLeftAt([ended, joined], station)).toEqual([]);
    expect(
      searchesLeftAt(
        [ended, joined.searchEnded('Stopped by a person.', LATER, 'team')],
        station,
      ).map((each) => each.value),
    ).toEqual(['pattern_loop']);
  });

  it('settles the pattern that asked for a search before those that went to it, since one back with the team joins a search its lead still leads', () => {
    const searching = promptLoop()
      .claimedForSearch(LATER)
      .filedToSearch(LATER, LATER);
    const joined = failing()
      .linkedTo(searching, 'Same command', LATER)
      .searchJoined(searching, LATER);
    const ended = 'No candidate beat the live config.';
    const followerBack = joined.searchEnded(ended, LATER);
    // The follower settled first: the link pass sends it back into the search the lead has not left yet.
    const [plan] = patternLinksOf([searching, followerBack], LATER);

    expect(
      joinedLeadFiling(
        followerBack.linkedTo(searching, 'Same command', LATER),
        searching,
        LATER,
      ).state,
    ).toBe('fixing');
    expect([plan.pattern.id.value, plan.link?.to.id.value]).toEqual([
      'pattern_failing',
      'pattern_loop',
    ]);
    // The lead settled first: the follower stays with the team.
    const leadBack = searching.searchEnded(ended, LATER);

    expect(
      joinedLeadFiling(
        followerBack.linkedTo(leadBack, 'Same command', LATER),
        leadBack,
        LATER,
      ).state,
    ).toBe('surfaced');
    expect(
      searchAskersFirst([joined, searching]).map((each) => each.id.value),
    ).toEqual(['pattern_loop', 'pattern_failing']);
  });

  it('keeps the search a pattern went to when a person unlinks it, and never links it again', () => {
    const searching = promptLoop()
      .claimedForSearch(LATER)
      .filedToSearch(LATER, LATER);
    const joined = failing()
      .linkedTo(searching, 'Same command', LATER)
      .searchJoined(searching, LATER);
    const { separated } = unlinkingOf(joined, [searching, joined]);

    expect(separated.link).toBeNull();
    expect(separated.searchAsk.equals(searching.id)).toBe(true);
    expect(separated.awaitsConfigChange).toBe(true);

    const waitingAgain = failing('pattern_failing').separated([searching]);

    expect(linksOf([searching, waitingAgain])).toEqual([
      { id: 'pattern_failing', to: null, reason: null },
    ]);
  });
});

describe('linking patterns of one fault with Spotlight’s own tools (R11-P3-22)', () => {
  const gh = (tasks: readonly string[], station = 'station_glossary') =>
    aToolCallPattern({
      id: 'pattern_gh',
      detector: 'failing-tool-call',
      command: 'gh pr create',
      error: 'To get started with GitHub CLI, please run: gh auth login',
      tasks,
      at: LATER,
      station,
    });
  const handover = aToolCallPattern({
    id: 'pattern_handover',
    detector: 'failing-tool-call',
    command: 'spotlight handover',
    error:
      'the task has no pull request, and this station opens it. Open it with `spotlight tools call pull-request`',
    tasks: GLOSSARY_TASKS,
    at: NOW,
  });

  it('links a gh pr create that fails and a handover refused for the missing pull request, on other tasks, into one station search', () => {
    const other = gh(['task_w', 'task_x', 'task_y']);

    expect(overlapOf(handover, other)).toBe(
      'Same fault: the runs do not open the pull request through Spotlight',
    );
    expect(linksOf([other, handover])).toEqual([
      {
        id: 'pattern_gh',
        to: 'pattern_handover',
        reason:
          'Same fault: the runs do not open the pull request through Spotlight',
      },
      { id: 'pattern_handover', to: null, reason: null },
    ]);

    const linked = other.linkedTo(handover, 'Same fault', LATER);

    expect(linkRouteOf(linked, [handover, linked])).toBe(
      'One station search, as all are about its config',
    );
  });

  it('does not link a gh call that is not signed in with the handover refused for the missing pull request: each asks for its own tool', () => {
    const signedOut = aToolCallPattern({
      id: 'pattern_gh_auth',
      detector: 'failing-tool-call',
      command: 'gh auth status',
      error:
        'You are not logged into any GitHub hosts. To log in, run: gh auth login',
      tasks: ['task_w', 'task_x', 'task_y'],
      at: LATER,
    });

    expect(overlapOf(handover, signedOut)).toBeNull();
  });

  it('does not link the same fault at another station', () => {
    expect(
      overlapOf(handover, gh(['task_w', 'task_x', 'task_y'], 'station_terms')),
    ).toBeNull();
  });
});
