import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  type HeadObjectCommandOutput,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { KeyOverlay } from '@platform/storage/key-overlay';
import type { S3Clients } from '@platform/storage/s3-clients';
import { missing } from '@platform/storage/s3-objects';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { StorageNotConfiguredError } from '@work/application/errors/storage-not-configured.error';
import type { ArtifactFilesPort } from '@work/application/ports/artifact-files.port';
import type {
  AttachmentContent,
  AttachmentStorePort,
  UploadGrant,
  Wanted,
} from '@work/application/ports/attachment-store.port';
import { InvalidAttachmentError } from '@work/domain/exceptions/invalid-attachment.error';
import type { AttachmentId } from '@work/domain/value-objects/attachment-id.vo';
import { Attachment } from '@work/domain/value-objects/attachment.vo';

const SIGNED_FOR = 15 * 60;

const UPLOADER = 'uploader';
const NAME = 'name';

const pendingKeyOf = (workspaceId: WorkspaceId, id: AttachmentId): string =>
  `pending/${workspaceId.value}/${id.value}`;

const keyOf = (workspaceId: WorkspaceId, id: AttachmentId): string =>
  `workspaces/${workspaceId.value}/attachments/${id.value}`;

const encoded = (name: string): string => encodeURIComponent(name);

const decoded = (name: string | undefined, fallback: string): string => {
  try {
    return nonEmpty(name) ? decodeURIComponent(name) : fallback;
  } catch {
    return fallback;
  }
};

const described = (
  id: AttachmentId,
  head: HeadObjectCommandOutput,
): Attachment =>
  Attachment.of({
    id: id.value,
    name: decoded(head.Metadata?.[NAME], id.value),
    contentType: head.ContentType,
    size: head.ContentLength ?? -1,
  });

export class S3AttachmentStore
  implements AttachmentStorePort, ArtifactFilesPort
{
  private readonly store: S3Client;
  private readonly signer: S3Client;
  private readonly runners: S3Client;
  private readonly bucket: string;
  private readonly keys: KeyOverlay;

  constructor(clients: S3Clients) {
    this.bucket = clients.bucket;
    this.keys = clients.keys;
    this.store = clients.store;
    this.signer = clients.signer;
    this.runners = clients.machineSigner;
  }

  async grant(
    workspaceId: WorkspaceId,
    uploader: UserId | RunId,
    file: Attachment,
  ): Promise<UploadGrant> {
    this.assertBucket();

    const headers = {
      'content-type': file.contentType,
      [`x-amz-meta-${UPLOADER}`]: uploader.value,
      [`x-amz-meta-${NAME}`]: encoded(file.name),
    };

    const url = await getSignedUrl(
      // A sandbox can reach the storage at another address than a browser.
      uploader instanceof RunId ? this.runners : this.signer,
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: this.keys.writeKey(pendingKeyOf(workspaceId, file.id)),
        ContentType: file.contentType,
        ContentLength: file.size,
        Metadata: { [UPLOADER]: uploader.value, [NAME]: encoded(file.name) },
      }),
      {
        expiresIn: SIGNED_FOR,
        signableHeaders: new Set(['content-type', 'content-length']),
        unhoistableHeaders: new Set(Object.keys(headers)),
      },
    );

    return { url, headers };
  }

  async uploadedByAnother(
    workspaceId: WorkspaceId,
    id: AttachmentId,
    uploader: UserId,
  ): Promise<boolean> {
    this.assertBucket();

    const head =
      (await this.storedHead(workspaceId, id)) ??
      (await this.pending(workspaceId, id));

    return head !== null && head.Metadata?.[UPLOADER] !== uploader.value;
  }

  async received(
    workspaceId: WorkspaceId,
    ids: readonly AttachmentId[],
    uploadedBy?: RunId,
  ): Promise<Attachment[]> {
    if (ids.length === 0) {
      return [];
    }

    this.assertBucket();

    const distinct = [
      ...new Map(ids.map((id) => [id.value, id] as const)).values(),
    ];

    return Promise.all(
      distinct.map(async (id) => {
        const head =
          (await this.storedHead(workspaceId, id)) ??
          (await this.pending(workspaceId, id));

        if (!head) {
          throw new InvalidAttachmentError('was never uploaded');
        }
        if (uploadedBy && head.Metadata?.[UPLOADER] !== uploadedBy.value) {
          throw new InvalidAttachmentError('was not uploaded by this run');
        }

        return described(id, head);
      }),
    );
  }

  async save(
    workspaceId: WorkspaceId,
    file: Attachment,
    bytes: Uint8Array,
  ): Promise<void> {
    this.assertBucket();

    await this.store.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: this.keys.writeKey(keyOf(workspaceId, file.id)),
        Body: bytes,
        ContentType: file.contentType,
        Metadata: { [NAME]: encoded(file.name) },
      }),
    );
  }

  async copy(
    workspaceId: WorkspaceId,
    from: Attachment,
    to: Attachment,
  ): Promise<void> {
    this.assertBucket();

    await this.store.send(
      new CopyObjectCommand({
        Bucket: this.bucket,
        CopySource: `${this.bucket}/${await this.storedKey(workspaceId, from.id)}`,
        Key: this.keys.writeKey(keyOf(workspaceId, to.id)),
        MetadataDirective: 'COPY',
      }),
    );
  }

  async link(
    workspaceId: WorkspaceId,
    file: Attachment,
    wanted: Wanted,
  ): Promise<string> {
    this.assertBucket();

    return this.signed(
      await this.storedKey(workspaceId, file.id),
      file,
      wanted,
    );
  }

  async linkPending(
    workspaceId: WorkspaceId,
    id: AttachmentId,
    wanted: Wanted,
  ): Promise<string | null> {
    this.assertBucket();

    const pending = await this.keys.locate(
      this.store,
      this.bucket,
      pendingKeyOf(workspaceId, id),
    );

    return pending
      ? this.signed(pending.key, described(id, pending.head), wanted)
      : null;
  }

  private signed(
    key: string,
    file: Attachment,
    wanted: Wanted,
  ): Promise<string> {
    // Non-image files and SVG files download and do not render, so they cannot run as pages.
    const shown =
      wanted === 'shown' && file.image && file.contentType !== 'image/svg+xml';

    return getSignedUrl(
      this.signer,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ResponseContentType: file.contentType,
        ResponseContentDisposition: `${shown ? 'inline' : 'attachment'}; filename*=UTF-8''${encoded(file.name)}`,
      }),
      { expiresIn: SIGNED_FOR },
    );
  }

  async open(
    workspaceId: WorkspaceId,
    file: Attachment,
  ): Promise<AttachmentContent> {
    this.assertBucket();

    const read = await this.store.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: await this.storedKey(workspaceId, file.id),
      }),
    );

    if (!read.Body) {
      throw new InvalidAttachmentError('is no longer stored');
    }

    return {
      bytes: await read.Body.transformToByteArray(),
      contentType: read.ContentType ?? file.contentType,
    };
  }

  async stored(
    workspaceId: WorkspaceId,
    ids: readonly AttachmentId[],
  ): Promise<boolean> {
    if (ids.length === 0) {
      return true;
    }

    this.assertBucket();

    const found = await Promise.all(
      ids.map(
        async (id) =>
          (await this.storedHead(workspaceId, id)) ??
          (await this.pending(workspaceId, id)),
      ),
    );

    return found.every((head) => head !== null);
  }

  async taken(
    workspaceId: WorkspaceId,
    files: readonly Attachment[],
  ): Promise<void> {
    if (files.length === 0) {
      return;
    }

    this.assertBucket();

    await Promise.all(files.map((file) => this.movedIn(workspaceId, file.id)));
  }

  async discard(
    workspaceId: WorkspaceId,
    ids: readonly AttachmentId[],
  ): Promise<void> {
    if (ids.length === 0) {
      return;
    }

    this.assertBucket();

    await Promise.all(
      ids.map(async (id) => {
        const key = await this.storedKey(workspaceId, id);

        if (this.keys.owns(key)) {
          await this.store
            .send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }))
            .catch(missing);
        }
      }),
    );
  }

  private async movedIn(
    workspaceId: WorkspaceId,
    id: AttachmentId,
  ): Promise<void> {
    if (await this.storedHead(workspaceId, id)) {
      return;
    }

    const from = await this.keys.readKey(
      this.store,
      this.bucket,
      pendingKeyOf(workspaceId, id),
    );
    const copied = await this.store
      .send(
        new CopyObjectCommand({
          Bucket: this.bucket,
          CopySource: `${this.bucket}/${from}`,
          Key: this.keys.writeKey(keyOf(workspaceId, id)),
          MetadataDirective: 'COPY',
        }),
      )
      .catch(missing);

    if (!copied) {
      if (!(await this.storedHead(workspaceId, id))) {
        throw new InvalidAttachmentError('was never uploaded');
      }

      return;
    }

    if (!this.keys.owns(from)) {
      return;
    }

    await this.store
      .send(new DeleteObjectCommand({ Bucket: this.bucket, Key: from }))
      .catch(missing);
  }

  private storedKey(
    workspaceId: WorkspaceId,
    id: AttachmentId,
  ): Promise<string> {
    return this.keys.readKey(this.store, this.bucket, keyOf(workspaceId, id));
  }

  private async storedHead(
    workspaceId: WorkspaceId,
    id: AttachmentId,
  ): Promise<HeadObjectCommandOutput | null> {
    return (
      (await this.keys.locate(this.store, this.bucket, keyOf(workspaceId, id)))
        ?.head ?? null
    );
  }

  private async pending(
    workspaceId: WorkspaceId,
    id: AttachmentId,
  ): Promise<HeadObjectCommandOutput | null> {
    return (
      (
        await this.keys.locate(
          this.store,
          this.bucket,
          pendingKeyOf(workspaceId, id),
        )
      )?.head ?? null
    );
  }

  private assertBucket(): void {
    if (!this.bucket) {
      throw new StorageNotConfiguredError('Attachment');
    }
  }
}
