import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { InvalidAttachmentError } from '@work/domain/exceptions/invalid-attachment.error';
import {
  Attachment,
  MAX_ATTACHMENT_BYTES,
} from '@work/domain/value-objects/attachment.vo';
import { describe, expect, it } from 'vitest';

const file = (overrides: Partial<Parameters<typeof Attachment.of>[0]> = {}) =>
  Attachment.of({
    id: 'file_1',
    name: 'queue.png',
    contentType: 'image/png',
    size: 4096,
    ...overrides,
  });

describe('Attachment', () => {
  it('keeps only the last part of a path it arrived with', () => {
    expect(file({ name: '../../etc/passwd' }).name).toBe('passwd');
    expect(file({ name: 'C:\\Users\\ada\\queue.png' }).name).toBe('queue.png');
  });

  it('keeps the end of a long name, and no half of an emoji', () => {
    expect(file({ name: `🚀${'a'.repeat(199)}` }).name).toBe('a'.repeat(199));
    expect(file({ name: `🚀${'a'.repeat(198)}` }).name).toBe(
      `🚀${'a'.repeat(198)}`,
    );
  });

  it('drops what a directory name cannot contain, leading dots included', () => {
    expect(file({ name: '.\u0000hidden\u001f.log' }).name).toBe('hidden.log');
  });

  it.each([
    [' .env', 'env'],
    ['. . .env', 'env'],
    ['.. .config.json ', 'config.json'],
    ['\u2028.\ufeff.env', 'env'],
    ['.\ude80 .env', 'env'],
    [`🚀${'a'.repeat(199)}`, 'a'.repeat(199)],
  ])('cleans %j so that it is read back as it was kept', (raw, name) => {
    const kept = file({ name: raw });

    expect(kept.name).toBe(name);
    expect(file({ name: kept.name }).name).toBe(name);
    expect(
      Attachment.rehydrate({ ...kept, id: kept.id.value }).equals(kept),
    ).toBe(true);
  });

  it.each([
    ['.env', 'env'],
    ['. .env', 'env'],
    ['..', 'file'],
  ])('reads the stored name %j as %j', (name, read) => {
    expect(
      Attachment.rehydrate({
        id: 'file_1',
        name,
        contentType: 'text/plain',
        size: 10,
      }).name,
    ).toBe(read);
  });

  it('keeps the extension of a name too long to keep whole', () => {
    const named = file({ name: `${'a'.repeat(300)}.png` }).name;

    expect(named).toHaveLength(200);
    expect(named.endsWith('.png')).toBe(true);
  });

  it('rejects a name that is nothing once cleaned', () => {
    expect(() => file({ name: '...' })).toThrow(InvalidAttachmentError);
  });

  it('rejects an id that could name somewhere else', () => {
    expect(() => file({ id: '../file_2' })).toThrow(InvalidAttachmentError);
    expect(() => file({ id: '' })).toThrow(InvalidAttachmentError);
  });

  it('rejects a file larger than the most one may weigh', () => {
    expect(file({ size: MAX_ATTACHMENT_BYTES }).size).toBe(
      MAX_ATTACHMENT_BYTES,
    );
    expect(() => file({ size: MAX_ATTACHMENT_BYTES + 1 })).toThrow(
      'must be no larger than 25 MB',
    );
  });

  it('rejects a size that is not a count of bytes', () => {
    expect(() => file({ size: -1 })).toThrow(InvalidAttachmentError);
    expect(() => file({ size: 1.5 })).toThrow(InvalidAttachmentError);
  });

  it('calls a type it cannot read nameless bytes', () => {
    expect(file({ contentType: '' }).contentType).toBe(
      'application/octet-stream',
    );
    expect(file({ contentType: 'not a type' }).contentType).toBe(
      'application/octet-stream',
    );
    expect(file({ contentType: 'Image/PNG' }).contentType).toBe('image/png');
  });

  it('is the same file only where nothing about it differs', () => {
    expect(file().equals(file())).toBe(true);
    expect(file().equals(file({ name: 'renamed.png' }))).toBe(false);
    expect(file().equals(file({ size: 8192 }))).toBe(false);
    expect(file().equals(file({ id: 'file_2' }))).toBe(false);
  });

  it('reads back what was stored under the rules it was made with', () => {
    const stored = Attachment.rehydrate({
      id: 'file_1',
      name: 'trace.png',
      contentType: 'image/png',
      size: 10,
    });

    expect([stored.name, stored.contentType, stored.size]).toEqual([
      'trace.png',
      'image/png',
      10,
    ]);
  });

  it('refuses a stored attachment that breaks those rules', () => {
    expect(() =>
      Attachment.rehydrate({
        id: 'file_1',
        name: 'hidden/name',
        contentType: 'image/png',
        size: 10,
      }),
    ).toThrow(InconsistentStateError);
    expect(() =>
      Attachment.rehydrate({
        id: 'file_1',
        name: 'trace.png',
        contentType: 'image/png',
        size: MAX_ATTACHMENT_BYTES * 2,
      }),
    ).toThrow(InconsistentStateError);
  });

  it('says whether a size may be stored at all', () => {
    expect(Attachment.tooLarge(MAX_ATTACHMENT_BYTES)).toBe(false);
    expect(Attachment.tooLarge(MAX_ATTACHMENT_BYTES + 1)).toBe(true);
  });

  it('is shown as a picture only where it is one', () => {
    expect(file().image).toBe(true);
    expect(file({ contentType: 'application/pdf' }).image).toBe(false);
  });

  it('is a video only where its content type says so', () => {
    expect(file({ contentType: 'video/quicktime' }).video).toBe(true);
    expect(file().video).toBe(false);
  });
});
