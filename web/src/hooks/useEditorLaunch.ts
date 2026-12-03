import { useEffect, useReducer } from 'react';

import { useEditorConnection } from '@/hooks/api/useEditorConnection';
import { useLaunchCheck } from '@/hooks/useLaunchCheck';
import { useStoredState } from '@/hooks/useStoredState';
import {
  type EditorApp,
  type EditorSetupReason,
  editorLink,
  isEditorApp,
  type SandboxTarget,
  sandboxAlias,
} from '@/lib/editor';
import {
  editorLaunchMachine,
  LAUNCH_IDLE,
  setupOf,
} from '@/lib/editor-launch-machine';

const EDITOR_KEY = 'spotlight.editor-app';

const CONNECT_WAIT_MS = 20_000;
const WATCH_LIMIT_MS = 10 * 60_000;

export type EditorSetupState = {
  readonly open: boolean;
  readonly reason: EditorSetupReason;
  readonly app: EditorApp;
  readonly close: () => void;
};

type EditorLaunchResult = {
  preferred: 'vscode' | 'cursor';
  linkTo: (app: EditorApp) => string;
  followed: (app: EditorApp) => void;
  open: (app: EditorApp) => void;
  setup: EditorSetupState;
};

export function useEditorLaunch(
  slug: string,
  target: SandboxTarget,
): EditorLaunchResult {
  const [stored, store] = useStoredState(EDITOR_KEY, 'vscode');
  const [launch, dispatch] = useReducer(editorLaunchMachine, LAUNCH_IDLE);
  const { launched } = useLaunchCheck(() => dispatch({ type: 'missed' }));
  const since = launch.state === 'idle' ? null : launch.since;
  const answer = useEditorConnection(target, slug, since).data;
  const preferred: EditorApp = isEditorApp(stored) ? stored : 'vscode';
  const alias = sandboxAlias(target, slug);

  useEffect(() => {
    if (since === null) {
      return;
    }

    const late = setTimeout(() => dispatch({ type: 'late' }), CONNECT_WAIT_MS);
    const ended = setTimeout(() => dispatch({ type: 'ended' }), WATCH_LIMIT_MS);

    return () => {
      clearTimeout(late);
      clearTimeout(ended);
    };
  }, [since]);

  useEffect(() => {
    if (since !== null && answer === true) {
      dispatch({ type: 'connected' });
    }
  }, [since, answer]);

  const followed = (app: EditorApp) => {
    store(app);
    dispatch({ type: 'followed', app, since: Date.now() });
    launched();
  };

  const shown = setupOf(launch, answer);

  return {
    preferred,
    linkTo: (app: EditorApp) => editorLink(app, alias),
    followed,
    open: (app: EditorApp) => {
      window.location.assign(editorLink(app, alias));
      followed(app);
    },
    setup: {
      open: shown.open,
      reason: shown.reason,
      app: launch.state === 'idle' ? preferred : launch.app,
      close: () => dispatch({ type: 'closed' }),
    },
  };
}
