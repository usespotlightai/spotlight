export interface NotebookRevisionDto {
  readonly revision: number;
  readonly by: {
    readonly kind: 'run' | 'person';
    readonly id: string;
  };
  readonly at: Date;
}

export interface NotebookDto {
  // 0 and an empty body before anybody wrote in it.
  readonly revision: number;
  readonly body: string;
  readonly written: Omit<NotebookRevisionDto, 'revision'> | null;
}
