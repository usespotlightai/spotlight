import { aSurfacedPattern } from '@maintenance/domain/aggregates/pattern.fake-spec';
import { aToolCallPattern } from '@maintenance/domain/aggregates/usage-pattern.fake-spec';
import {
  followersOf,
  leadOf,
  overlapOf,
  patternLinksOf,
} from '@maintenance/domain/services/pattern-links';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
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
