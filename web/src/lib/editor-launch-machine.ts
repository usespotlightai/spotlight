import type { EditorApp, EditorSetupReason } from '@/lib/editor';

export type EditorLaunch =
  | { readonly state: 'idle' }
  | {
      readonly state: 'watching' | 'overdue';
      readonly app: EditorApp;
      readonly since: number;
    }
  | {
      readonly state: 'unopened';
      readonly app: EditorApp;
      readonly since: number | null;
    };

export type EditorLaunchEvent =
  | {
      readonly type: 'followed';
      readonly app: EditorApp;
      readonly since: number;
    }
  | { readonly type: 'missed' }
  | { readonly type: 'late' }
  | { readonly type: 'connected' }
  | { readonly type: 'ended' }
  | { readonly type: 'closed' };

export const LAUNCH_IDLE: EditorLaunch = { state: 'idle' };

export const editorLaunchMachine = (
  launch: EditorLaunch,
  event: EditorLaunchEvent,
): EditorLaunch => {
  if (event.type === 'followed') {
    return { state: 'watching', app: event.app, since: event.since };
  }

  if (launch.state === 'idle') {
    return launch;
  }

  switch (event.type) {
    case 'missed':
      return launch.state === 'watching'
        ? { ...launch, state: 'unopened' }
        : launch;
    case 'late':
      return launch.state === 'watching'
        ? { ...launch, state: 'overdue' }
        : launch;
    case 'ended':
      if (launch.state !== 'unopened') {
        return LAUNCH_IDLE;
      }
      return launch.since === null ? launch : { ...launch, since: null };
    case 'connected':
    case 'closed':
      return LAUNCH_IDLE;
  }
};

export type EditorSetupShown = {
  readonly open: boolean;
  readonly reason: EditorSetupReason;
};

export const setupOf = (
  launch: EditorLaunch,
  answer: boolean | undefined,
): EditorSetupShown => {
  switch (launch.state) {
    case 'unopened':
      return { open: true, reason: 'not-opened' };
    case 'overdue':
      return { open: answer === false, reason: 'not-connected' };
    case 'idle':
    case 'watching':
      return { open: false, reason: 'not-connected' };
  }
};
