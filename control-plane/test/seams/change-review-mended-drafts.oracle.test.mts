// How stacks of one change share a draft, when the drafted one is mended because a layer fails, or many sessions fail.
//
//   the drafted one is mended    // → the others wait for the mended layers
//   nothing mends it    // → the others take the layers as they were
//   it pauses between two sessions that mend it    // → one whose draft failed still waits
//   one that follows it is opened    // → it takes the layers at once
import { oracleProperty } from '@tanstack/oracles';

import { judgedOver, MENDED_OR_DRAWN } from './shared-draft-laws.mjs';

oracleProperty({
  id: 'change-review-mended-drafts',
  law: {
    statement:
      'Stacks of one change that people open share a draft: one asks for no session while another has layers, or while a session drafts or mends another. A stack that was never drafted waits for such a session for half an hour, and one whose draft failed for up to a day, for each session. One whose draft failed also waits in the pause between two sessions that mend another. When a drafted stack is mended, that happens later than before, so other stacks may ask for drafts they did not need before: in these histories at most one for each stack that someone opens while another is mended, and one for each that someone opens while the good draft is still being made, when a session goes on for more than half an hour. Whenever a stack would have had layers, one has them. A stack ends without the layers it would have had only after four sessions of its own that gave nothing, or one that was silent for a day, as long as no server is lost, and none waits for ever. A stack asks for its session a look after the sessions it waited for, and one look more. One that follows a stack of the same change takes its layers at once, even while that one is mended.',
    authority:
      'The rule of the team: a person opening the page while the agent works must not pay for a second draft of the same change, and a silent session must not hold up a stack that was never drafted for longer than half an hour. What happened before is the same code with stacks that never step back.',
    limits:
      'Two or three stacks of one change in one task, opened in any order within an hour and a half, and one more that follows the first drafted one. Up to twelve sessions draft, mend or fail after 1 to 200 minutes, the same whichever stack they are asked for. One server takes up all that is due before any of it is decided, once a minute, with the lock of the task. Lost servers and sessions that are silent for a day are in change-review-stack-drafting, that a stack waits for a day at most for each session is in the spec of held-stacks, and the lock itself is in the database tests. How many more drafts a mending can cost in other histories is not known.',
  },
  owns: [
    'src/contexts/change-review/application/services/generate-change-stack.service.ts#GenerateChangeStack.letTwinGoFirst',
    'src/contexts/change-review/domain/services/held-stacks.ts#awaitsTwin',
    'src/contexts/change-review/domain/aggregates/change-stack.aggregate.ts#ChangeStack.stepBack',
  ],
  ...judgedOver(MENDED_OR_DRAWN),
});
