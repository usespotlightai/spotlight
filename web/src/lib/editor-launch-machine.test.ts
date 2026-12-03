import { describe, expect, it } from 'vitest';

import {
  type EditorLaunch,
  type EditorLaunchEvent,
  editorLaunchMachine,
  LAUNCH_IDLE,
  setupOf,
} from '@/lib/editor-launch-machine';

const watching: EditorLaunch = { state: 'watching', app: 'cursor', since: 5 };
const overdue: EditorLaunch = { state: 'overdue', app: 'cursor', since: 5 };
const unopened: EditorLaunch = { state: 'unopened', app: 'cursor', since: 5 };

const followed: EditorLaunchEvent = {
  type: 'followed',
  app: 'vscode',
  since: 9,
};
const on = (
  type: Exclude<EditorLaunchEvent['type'], 'followed'>,
): EditorLaunchEvent => ({ type });

describe('editorLaunchMachine', () => {
  it.each<[EditorLaunch, EditorLaunchEvent, EditorLaunch]>([
    [LAUNCH_IDLE, followed, { state: 'watching', app: 'vscode', since: 9 }],
    [overdue, followed, { state: 'watching', app: 'vscode', since: 9 }],
    [watching, on('missed'), unopened],
    [watching, on('late'), overdue],
    [watching, on('connected'), LAUNCH_IDLE],
    [watching, on('ended'), LAUNCH_IDLE],
    [watching, on('closed'), LAUNCH_IDLE],
    [overdue, on('connected'), LAUNCH_IDLE],
    [overdue, on('ended'), LAUNCH_IDLE],
    [overdue, on('closed'), LAUNCH_IDLE],
    [unopened, on('connected'), LAUNCH_IDLE],
    [unopened, on('closed'), LAUNCH_IDLE],
    [unopened, on('ended'), { ...unopened, since: null }],
  ])('moves from %j on %j', (from, event, to) => {
    expect(editorLaunchMachine(from, event)).toEqual(to);
  });

  it.each<[EditorLaunch, EditorLaunchEvent]>([
    [LAUNCH_IDLE, on('missed')],
    [LAUNCH_IDLE, on('late')],
    [LAUNCH_IDLE, on('connected')],
    [LAUNCH_IDLE, on('ended')],
    [LAUNCH_IDLE, on('closed')],
    [overdue, on('missed')],
    [overdue, on('late')],
    [unopened, on('missed')],
    [unopened, on('late')],
    [{ ...unopened, since: null }, on('ended')],
  ])('refuses in %j the event %j', (from, event) => {
    expect(editorLaunchMachine(from, event)).toBe(from);
  });
});

describe('setupOf', () => {
  it('asks to set up the computer when the editor did not open', () => {
    expect(setupOf(unopened, undefined)).toEqual({
      open: true,
      reason: 'not-opened',
    });
  });

  it('says the editor did not connect only once Spotlight answers no', () => {
    expect(setupOf(overdue, false)).toEqual({
      open: true,
      reason: 'not-connected',
    });
    expect(setupOf(overdue, undefined).open).toBe(false);
  });

  it('shows nothing while it watches or rests', () => {
    expect(setupOf(watching, false).open).toBe(false);
    expect(setupOf(LAUNCH_IDLE, false).open).toBe(false);
  });
});
