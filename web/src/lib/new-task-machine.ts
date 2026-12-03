export type NewTaskForm =
  | { readonly state: 'editing'; readonly refusal: string | null }
  | { readonly state: 'creating' };

export type NewTaskEvent =
  | { readonly type: 'edited' }
  | { readonly type: 'submitted' }
  | { readonly type: 'created' }
  | { readonly type: 'refused'; readonly refusal: string }
  | { readonly type: 'reset' };

export const NEW_TASK_EDITING: NewTaskForm = {
  state: 'editing',
  refusal: null,
};

export const newTaskForm = (
  form: NewTaskForm,
  event: NewTaskEvent,
): NewTaskForm => {
  switch (event.type) {
    case 'edited':
    case 'reset':
      return form.state === 'editing' && form.refusal !== null
        ? NEW_TASK_EDITING
        : form;
    case 'submitted':
      return form.state === 'editing' ? { state: 'creating' } : form;
    case 'created':
      return form.state === 'creating' ? NEW_TASK_EDITING : form;
    case 'refused':
      return form.state === 'creating'
        ? { state: 'editing', refusal: event.refusal }
        : form;
  }
};
