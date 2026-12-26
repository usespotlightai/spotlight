import { endOf } from '@shared-kernel/domain/end-of';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { InvalidAttachmentError } from '@work/domain/exceptions/invalid-attachment.error';
import { AttachmentId } from '@work/domain/value-objects/attachment-id.vo';

export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

const MAX_NAME = 200;

const CONTENT_TYPE = /^[\w.+-]+\/[\w.+-]+$/;

const UNNAMEABLE = 'application/octet-stream';

// Dots and spaces, and the second half of a character the cut went through.
const LEADING = /^[\s.\udc00-\udfff]+/;

const NAMELESS = 'file';

const named = (raw: string): string =>
  endOf(
    // oxlint-disable-next-line no-control-regex -- a file name must not contain these characters
    (raw.split(/[\\/]/).pop() ?? '').replace(/[\u0000-\u001f\u007f]/g, ''),
    MAX_NAME,
  )
    .replace(LEADING, '')
    .trimEnd();

// A stored name may begin with a dot, and is read without it.
const read = (stored: string): string | null => {
  const name = stored.replace(LEADING, '');

  return stored === '' || named(name) !== name ? null : name || NAMELESS;
};

export class Attachment {
  private constructor(
    readonly id: AttachmentId,
    readonly name: string,
    readonly contentType: string,
    readonly size: number,
  ) {}

  static of(input: {
    id: string;
    name: string;
    contentType?: string | null;
    size: number;
  }): Attachment {
    const id = AttachmentId.of(input.id);
    const name = named(input.name);

    if (!name) {
      throw new InvalidAttachmentError('name must not be empty');
    }
    if (!Number.isInteger(input.size) || input.size < 0) {
      throw new InvalidAttachmentError('size must be a whole number of bytes');
    }
    Attachment.assertSize(input.size);

    const type = input.contentType?.trim().toLowerCase() ?? '';

    return new Attachment(
      id,
      name,
      CONTENT_TYPE.test(type) ? type : UNNAMEABLE,
      input.size,
    );
  }

  static rehydrate(input: {
    id: string;
    name: string;
    contentType: string;
    size: number;
  }): Attachment {
    const name = read(input.name);

    if (
      name === null ||
      !Number.isInteger(input.size) ||
      input.size < 0 ||
      Attachment.tooLarge(input.size) ||
      !(
        CONTENT_TYPE.test(input.contentType) || input.contentType === UNNAMEABLE
      )
    ) {
      throw new InconsistentStateError(
        'attachment',
        'breaks the name, size or content type rules it was made with',
      );
    }

    return new Attachment(
      AttachmentId.of(input.id),
      name,
      input.contentType,
      input.size,
    );
  }

  static tooLarge(size: number): boolean {
    return size > MAX_ATTACHMENT_BYTES;
  }

  static assertSize(size: number): void {
    if (Attachment.tooLarge(size)) {
      throw new InvalidAttachmentError('must be no larger than 25 MB');
    }
  }

  copiedAs(id: AttachmentId): Attachment {
    return new Attachment(id, this.name, this.contentType, this.size);
  }

  get image(): boolean {
    return this.contentType.startsWith('image/');
  }

  get video(): boolean {
    return this.contentType.startsWith('video/');
  }

  equals(other: Attachment): boolean {
    return (
      this.id.equals(other.id) &&
      this.name === other.name &&
      this.contentType === other.contentType &&
      this.size === other.size
    );
  }
}
