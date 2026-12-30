// Why a run that nobody asked for may only read and propose. With 'only-answers' it may also answer or pass on one task:
// the one that its thread is for.
export type UnattendedLimit =
  | 'woken-from-outside'
  | 'only-looks-back'
  | 'only-answers';
