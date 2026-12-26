import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { GrantAttachmentUploadCommand } from '@work/application/commands/grant-attachment-upload.command';
import { GrantAttachmentUploadHandler } from '@work/application/commands/handlers/grant-attachment-upload.handler';
import type { AttachmentStorePort } from '@work/application/ports/attachment-store.port';
import type { WorkAccess } from '@work/application/services/work-access.service';
import type { Attachment } from '@work/domain/value-objects/attachment.vo';
import { describe, expect, it, vi } from 'vitest';

const OWN_ID = 'a17c4e02-9b3d-4f61-8e5a-0c2d7b9f4a13';

const granting = ({ taken = false } = {}) => {
  const grant = vi.fn(
    async (
      _workspaceId: WorkspaceId,
      _uploader: UserId,
      _file: Attachment,
    ) => ({
      url: 'https://files.example/put',
      headers: {},
    }),
  );
  const uploadedByAnother = vi.fn(async () => taken);
  const handler = new GrantAttachmentUploadHandler(
    partial<WorkAccess>({
      memberWorkspaceAt: async () => WorkspaceId.of('ws_1'),
    }),
    partial<AttachmentStorePort>({ grant, uploadedByAnother }),
    { generate: () => 'file_1' },
  );

  return { handler, grant, uploadedByAnother };
};

const asking = (id: string | null) =>
  new GrantAttachmentUploadCommand(
    'acme',
    'ada',
    'light.png',
    'image/png',
    3,
    id,
  );

describe('GrantAttachmentUploadHandler', () => {
  it('makes an id when the caller has none', async () => {
    const { handler, uploadedByAnother } = granting();

    await expect(handler.execute(asking(null))).resolves.toMatchObject({
      id: 'file_1',
    });
    expect(uploadedByAnother).not.toHaveBeenCalled();
  });

  it('takes the id of the caller, also when the same person sends it again', async () => {
    const { handler, grant } = granting();

    await handler.execute(asking(OWN_ID));
    await expect(handler.execute(asking(OWN_ID))).resolves.toMatchObject({
      id: OWN_ID,
    });

    const [, , file] = firstOf(grant.mock.calls) ?? [];
    expect(file?.id.value).toBe(OWN_ID);
  });

  it('never lets one person write over the upload of another', async () => {
    const { handler, grant } = granting({ taken: true });

    await expect(handler.execute(asking(OWN_ID))).rejects.toThrow(
      'id is already taken',
    );
    expect(grant).not.toHaveBeenCalled();
  });
});
