import type { WorkspaceToken } from '@/lib/token';

export type TokenDialog =
  | { readonly state: 'closed' }
  | { readonly state: 'creating' }
  | { readonly state: 'revoking'; readonly token: WorkspaceToken };

export type TokenDialogEvent =
  | { readonly type: 'create' }
  | { readonly type: 'revoke'; readonly token: WorkspaceToken }
  | { readonly type: 'close' };

export const TOKEN_DIALOG_CLOSED: TokenDialog = { state: 'closed' };

export const tokenDialog = (
  dialog: TokenDialog,
  event: TokenDialogEvent,
): TokenDialog => {
  switch (event.type) {
    case 'create':
      return dialog.state === 'closed' ? { state: 'creating' } : dialog;
    case 'revoke':
      return dialog.state === 'closed'
        ? { state: 'revoking', token: event.token }
        : dialog;
    case 'close':
      return dialog.state === 'closed' ? dialog : TOKEN_DIALOG_CLOSED;
  }
};
