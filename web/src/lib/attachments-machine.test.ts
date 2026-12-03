import { describe, expect, it } from 'vitest';

import type { PendingAttachment } from '@/lib/attachment';
import {
  type Attachments,
  attachmentsMachine,
  readinessOf,
} from '@/lib/attachments-machine';

const going: PendingAttachment = {
  key: 'k1',
  name: 'notes.txt',
  size: 5,
  contentType: 'text/plain',
  imageSource: null,
  state: 'uploading',
};

const done: PendingAttachment = {
  key: 'k2',
  name: 'shot.png',
  size: 3,
  contentType: 'image/png',
  imageSource: null,
  state: 'ready',
  id: 'att_2',
  uploadedAt: 10,
};

const broken: PendingAttachment = {
  key: 'k3',
  name: 'big.zip',
  size: 9,
  imageSource: null,
  state: 'failed',
  problem: 'Upload failed',
};

const all: Attachments = [going, done, broken];

describe('attachmentsMachine', () => {
  it('adds new attachments at the end', () => {
    expect(
      attachmentsMachine([done], { type: 'added', added: [going] }),
    ).toEqual([done, going]);
  });

  it('refuses to add nothing', () => {
    expect(attachmentsMachine(all, { type: 'added', added: [] })).toBe(all);
  });

  it('makes an upload ready', () => {
    expect(
      attachmentsMachine(all, {
        type: 'uploaded',
        key: 'k1',
        id: 'att_1',
        uploadedAt: 20,
      })[0],
    ).toEqual({
      key: 'k1',
      name: 'notes.txt',
      size: 5,
      contentType: 'text/plain',
      imageSource: null,
      state: 'ready',
      id: 'att_1',
      uploadedAt: 20,
    });
  });

  it('makes an upload failed, with its problem', () => {
    expect(
      attachmentsMachine(all, {
        type: 'failed',
        key: 'k1',
        problem: 'Upload failed',
      })[0],
    ).toEqual({
      key: 'k1',
      name: 'notes.txt',
      size: 5,
      contentType: 'text/plain',
      imageSource: null,
      state: 'failed',
      problem: 'Upload failed',
    });
  });

  it.each(['k2', 'k3', 'gone'])(
    'refuses an upload outcome for %s, which is not going up',
    (key) => {
      expect(
        attachmentsMachine(all, {
          type: 'uploaded',
          key,
          id: 'att_9',
          uploadedAt: 1,
        }),
      ).toBe(all);
      expect(
        attachmentsMachine(all, { type: 'failed', key, problem: 'x' }),
      ).toBe(all);
    },
  );

  it('removes an attachment', () => {
    expect(attachmentsMachine(all, { type: 'removed', key: 'k2' })).toEqual([
      going,
      broken,
    ]);
  });

  it('refuses to remove an attachment it does not have', () => {
    expect(attachmentsMachine(all, { type: 'removed', key: 'gone' })).toBe(all);
  });

  it('clears every attachment', () => {
    expect(attachmentsMachine(all, { type: 'cleared' })).toEqual([]);
  });

  it('refuses to clear when there is nothing', () => {
    const none: Attachments = [];

    expect(attachmentsMachine(none, { type: 'cleared' })).toBe(none);
  });

  it('puts back attachments in front, once each', () => {
    expect(
      attachmentsMachine([going], { type: 'restored', back: [done, going] }),
    ).toEqual([done, going]);
  });

  it('refuses to put back what it already has', () => {
    expect(attachmentsMachine(all, { type: 'restored', back: [done] })).toBe(
      all,
    );
  });
});

describe('readinessOf', () => {
  it('is failed while any attachment failed, then uploading, then ready', () => {
    expect(readinessOf([done, going, broken])).toBe('failed');
    expect(readinessOf([done, going])).toBe('uploading');
    expect(readinessOf([done])).toBe('ready');
    expect(readinessOf([])).toBe('ready');
  });
});
