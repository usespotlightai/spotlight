import { BadRequestException } from '@nestjs/common';
import {
  isJsonObject,
  type JsonObject,
} from '@shared-kernel/domain/json-value';
import type {
  PushedRefDto,
  PushFilesDto,
} from '@work/application/dto/push-files.dto';

const entriesOf = (body: unknown, field: string): readonly JsonObject[] => {
  const entries: unknown = isJsonObject(body) ? body[field] : undefined;

  if (Array.isArray(entries) && entries.every(isJsonObject)) {
    return entries;
  }

  throw new BadRequestException(`Field ${field} must be a list of objects.`);
};

const textOf = (entry: JsonObject, field: string): string => {
  const value = entry[field];

  if (typeof value === 'string') {
    return value;
  }

  throw new BadRequestException(`Field ${field} must be a text.`);
};

const flagOf = (entry: JsonObject, field: string): boolean => {
  const value = entry[field];

  if (typeof value === 'boolean') {
    return value;
  }

  throw new BadRequestException(`Field ${field} must be true or false.`);
};

const filesOf = (entry: JsonObject): readonly string[] => {
  const files: unknown = entry.files;

  if (
    Array.isArray(files) &&
    files.every((each): each is string => typeof each === 'string')
  ) {
    return files;
  }

  throw new BadRequestException('Field files must be a list of paths.');
};

const pushedRefOf = (entry: JsonObject): PushedRefDto => ({
  ref: textOf(entry, 'ref'),
  from: textOf(entry, 'from'),
  to: textOf(entry, 'to'),
  keepsCommits: flagOf(entry, 'keepsCommits'),
});

export const pushedRefsInput = (body: unknown): readonly PushedRefDto[] =>
  entriesOf(body, 'updates').map(pushedRefOf);

export const pushFilesInput = (body: unknown): readonly PushFilesDto[] =>
  entriesOf(body, 'pushes').map((entry) => ({
    ...pushedRefOf(entry),
    files: filesOf(entry),
    adds: flagOf(entry, 'adds'),
    complete: flagOf(entry, 'complete'),
  }));
