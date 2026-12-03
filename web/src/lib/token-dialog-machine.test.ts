import { describe, expect, it } from 'vitest';

import type { WorkspaceToken } from '@/lib/token';
import { TOKEN_DIALOG_CLOSED, tokenDialog } from '@/lib/token-dialog-machine';
import { partial } from '@/test/partial';

const token = partial<WorkspaceToken>({ id: 'tok_1', name: 'terraform' });
const creating = tokenDialog(TOKEN_DIALOG_CLOSED, { type: 'create' });
const revoking = tokenDialog(TOKEN_DIALOG_CLOSED, { type: 'revoke', token });

describe('tokenDialog', () => {
  it('opens the create dialog from closed', () => {
    expect(creating).toEqual({ state: 'creating' });
  });

  it('opens the revoke dialog for one token from closed', () => {
    expect(revoking).toEqual({ state: 'revoking', token });
  });

  it('closes either dialog', () => {
    expect(tokenDialog(creating, { type: 'close' })).toBe(TOKEN_DIALOG_CLOSED);
    expect(tokenDialog(revoking, { type: 'close' })).toBe(TOKEN_DIALOG_CLOSED);
  });

  it('refuses a second dialog over an open one', () => {
    expect(tokenDialog(creating, { type: 'revoke', token })).toBe(creating);
    expect(tokenDialog(revoking, { type: 'create' })).toBe(revoking);
    expect(tokenDialog(creating, { type: 'create' })).toBe(creating);
    expect(tokenDialog(revoking, { type: 'revoke', token })).toBe(revoking);
  });

  it('refuses to close what is closed', () => {
    expect(tokenDialog(TOKEN_DIALOG_CLOSED, { type: 'close' })).toBe(
      TOKEN_DIALOG_CLOSED,
    );
  });
});
