import type { Type } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import type { ListChangesDto } from '@work/application/dto/list-changes.dto';

export const SINCE_QUERY = {
  name: 'since',
  required: false,
  type: String,
  description:
    'The `position` of the last answer. Without it, or when the changes since then are not known, the answer starts the list again',
} as const;

export const listChangesOf = <T, R>(
  changes: ListChangesDto<T>,
  toResponse: (item: T) => R,
): ListChangesDto<R> => ({
  whole: changes.whole,
  items: changes.items.map(toResponse),
  removed: changes.removed,
  next: changes.next,
  position: changes.position,
});

export const listChangesResponseOf = <R>(
  name: string,
  representation: Type<R>,
): Type<ListChangesDto<R>> => {
  class ListChangesResponseDto implements ListChangesDto<R> {
    @ApiProperty({
      description:
        'True when the list starts again. The caller then drops every item it holds',
    })
    readonly whole: boolean = false;

    @ApiProperty({ type: representation, isArray: true })
    readonly items: readonly R[] = [];

    @ApiProperty({
      type: [String],
      description: 'The changed items that are not on the list',
    })
    readonly removed: readonly string[] = [];

    @ApiProperty({
      type: String,
      nullable: true,
      description:
        'When `whole` is true: pass as `before` to the list to read its next page; null on the last',
    })
    readonly next: string | null = null;

    @ApiProperty({
      description: 'The value to give as `since` in the next request',
    })
    readonly position: string = '';
  }

  Object.defineProperty(ListChangesResponseDto, 'name', { value: name });

  return ListChangesResponseDto;
};
