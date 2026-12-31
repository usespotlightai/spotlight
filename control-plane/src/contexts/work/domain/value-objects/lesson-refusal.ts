// Why a run may not propose a memory from what a person wrote on a task.
export type LessonRefusal =
  | 'not-in-an-agents-chat'
  | 'with-people-from-outside'
  | 'follows-text-from-outside'
  | 'teaches-nothing';
