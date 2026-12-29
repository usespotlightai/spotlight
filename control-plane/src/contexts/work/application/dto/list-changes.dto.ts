export interface ListChangesDto<T> {
  readonly whole: boolean;
  readonly items: readonly T[];
  readonly removed: readonly string[];
  readonly next: string | null;
  readonly position: string;
}
