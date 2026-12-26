import type { PendingAttachment } from '@/lib/attachment';

export type Attachments = readonly PendingAttachment[];

export type AttachmentsEvent =
  | { readonly type: 'added'; readonly added: Attachments }
  | {
      readonly type: 'uploaded';
      readonly key: string;
      readonly id: string;
      readonly uploadedAt: number;
    }
  | {
      readonly type: 'kept';
      readonly key: string;
      readonly id: string;
      readonly keptAt: number;
    }
  | { readonly type: 'failed'; readonly key: string; readonly problem: string }
  | { readonly type: 'removed'; readonly key: string }
  | { readonly type: 'cleared' }
  | { readonly type: 'restored'; readonly back: Attachments };

const awaitsUpload = (each: PendingAttachment): boolean =>
  each.state === 'uploading' ||
  (each.state === 'ready' && each.onDevice !== undefined);

const settled = (
  all: Attachments,
  key: string,
  done: (each: PendingAttachment) => PendingAttachment,
): Attachments =>
  all.some((each) => each.key === key && awaitsUpload(each))
    ? all.map((each) => (each.key === key ? done(each) : each))
    : all;

export const attachmentsMachine = (
  all: Attachments,
  event: AttachmentsEvent,
): Attachments => {
  switch (event.type) {
    case 'added':
      return event.added.length === 0 ? all : [...all, ...event.added];
    case 'uploaded':
      return settled(all, event.key, (each) => ({
        key: each.key,
        name: each.name,
        size: each.size,
        contentType: each.contentType,
        imageSource: each.imageSource,
        state: 'ready',
        id: event.id,
        uploadedAt: event.uploadedAt,
        ...(each.state === 'ready' && { onDevice: 'uploaded' }),
      }));
    case 'kept':
      return settled(all, event.key, (each) => ({
        key: each.key,
        name: each.name,
        size: each.size,
        contentType: each.contentType,
        imageSource: each.imageSource,
        state: 'ready',
        id: event.id,
        uploadedAt: event.keptAt,
        onDevice: 'waiting',
      }));
    case 'failed':
      return settled(all, event.key, (each) => ({
        key: each.key,
        name: each.name,
        size: each.size,
        contentType: each.contentType,
        imageSource: each.imageSource,
        state: 'failed',
        problem: event.problem,
      }));
    case 'removed':
      return all.some((each) => each.key === event.key)
        ? all.filter((each) => each.key !== event.key)
        : all;
    case 'cleared':
      return all.length === 0 ? all : [];
    case 'restored': {
      const back = event.back.filter(
        (each) => !all.some((kept) => kept.key === each.key),
      );

      return back.length === 0 ? all : [...back, ...all];
    }
  }
};

export type AttachmentsReadiness = 'ready' | 'uploading' | 'failed';

export const readinessOf = (included: Attachments): AttachmentsReadiness => {
  if (included.some((each) => each.state === 'failed')) {
    return 'failed';
  }

  return included.some((each) => each.state === 'uploading')
    ? 'uploading'
    : 'ready';
};
