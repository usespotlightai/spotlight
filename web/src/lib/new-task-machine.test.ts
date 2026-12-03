import { describe, expect, it } from 'vitest';

import { NEW_TASK_EDITING, newTaskForm } from '@/lib/new-task-machine';

const creating = newTaskForm(NEW_TASK_EDITING, { type: 'submitted' });
const refused = newTaskForm(creating, {
  type: 'refused',
  refusal: 'The station is gone.',
});

describe('newTaskForm', () => {
  it('creates once submitted', () => {
    expect(creating).toEqual({ state: 'creating' });
  });

  it('goes back to editing once created', () => {
    expect(newTaskForm(creating, { type: 'created' })).toBe(NEW_TASK_EDITING);
  });

  it('keeps the refusal once refused', () => {
    expect(refused).toEqual({
      state: 'editing',
      refusal: 'The station is gone.',
    });
  });

  it('clears the refusal on an edit or a reset', () => {
    expect(newTaskForm(refused, { type: 'edited' })).toBe(NEW_TASK_EDITING);
    expect(newTaskForm(refused, { type: 'reset' })).toBe(NEW_TASK_EDITING);
  });

  it('submits again after a refusal', () => {
    expect(newTaskForm(refused, { type: 'submitted' })).toEqual({
      state: 'creating',
    });
  });

  it('refuses a second submit, an edit or a reset while it creates', () => {
    expect(newTaskForm(creating, { type: 'submitted' })).toBe(creating);
    expect(newTaskForm(creating, { type: 'edited' })).toBe(creating);
    expect(newTaskForm(creating, { type: 'reset' })).toBe(creating);
  });

  it('refuses an outcome while it edits', () => {
    expect(newTaskForm(NEW_TASK_EDITING, { type: 'created' })).toBe(
      NEW_TASK_EDITING,
    );
    expect(
      newTaskForm(NEW_TASK_EDITING, { type: 'refused', refusal: 'No.' }),
    ).toBe(NEW_TASK_EDITING);
  });

  it('keeps a clean form on an edit', () => {
    expect(newTaskForm(NEW_TASK_EDITING, { type: 'edited' })).toBe(
      NEW_TASK_EDITING,
    );
  });
});
