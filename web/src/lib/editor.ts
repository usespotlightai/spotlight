import { atAddress, LOGIN_COMMAND, SSH_SETUP_COMMAND } from '@/lib/cli-command';
import { t } from '@/lib/i18n';

export type SandboxTarget = {
  readonly kind: 'task' | 'chat';
  readonly id: string;
};

export const EDITOR_APPS = ['vscode', 'cursor'] as const;

export type EditorApp = (typeof EDITOR_APPS)[number];

export const EDITOR_NAMES: Record<EditorApp, string> = {
  vscode: 'VS Code',
  cursor: 'Cursor',
};

export type EditorSetupReason = 'not-opened' | 'not-connected';

export const isEditorApp = (value: string): value is EditorApp =>
  (EDITOR_APPS as readonly string[]).includes(value);

export const sandboxAlias = (target: SandboxTarget, slug: string): string =>
  `${target.kind}-${target.id}.${slug}.spotlight`;

export const editorLink = (app: EditorApp, alias: string): string =>
  `${app}://vscode-remote/ssh-remote+${alias}/workspace`;

export type SetupStep = {
  readonly title: string;
  readonly command: string;
  readonly note?: string;
};

const EDITOR_TIMEOUT_SETTING = '"remote.SSH.connectTimeout": 600';

export const editorSetupSteps = (
  origin: string,
  app: EditorApp,
): readonly SetupStep[] => [
  {
    title: t('common.editor.installTheSpotlightCLI'),
    command: `curl -fsSL ${origin}/api/install.sh | sh`,
  },
  {
    title: t('common.editor.logIn'),
    command: atAddress(LOGIN_COMMAND, origin),
  },
  {
    title: t('common.editor.configureSSH'),
    command: atAddress(SSH_SETUP_COMMAND, origin),
  },
  {
    title: t('common.editor.addToTheEditorNamesSettings', {
      editor: EDITOR_NAMES[app],
    }),
    command: EDITOR_TIMEOUT_SETTING,
    note: t('common.editor.aStoppedSandboxCanTake', {
      command: SSH_SETUP_COMMAND,
    }),
  },
];
