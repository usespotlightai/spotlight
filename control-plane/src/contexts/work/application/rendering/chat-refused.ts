import { BranchPushRefused } from '@work/application/rendering/branch-push-refused';
import type { ChatRefusal } from '@work/domain/value-objects/chat-refusal';
import type { RequestedChange } from '@work/domain/value-objects/requested-change';

const ON_THE_TASK: Readonly<Record<RequestedChange, string>> = {
  stop: 'stop its run',
  hold: 'put it on hold',
  resume: 'let the line go on',
  move: 'move it',
  close: 'close it',
};

export const ChatRefused = {
  text(refusal: ChatRefusal): string {
    switch (refusal.kind) {
      case 'not-connected':
        return `${refusal.providedBy} acts as the person this is for, and they have not connected it. Ask them to connect it in their settings and to reply here.`;
      case 'another-approval-first':
        return `Another person approved another call of ${refusal.tool.value}. Make that call first, then this one.`;
      case 'woken-from-outside':
        return `This run follows text from outside, so you can’t use ${refusal.tool.value} here. Read, propose a task, or say what you found.`;
      case 'only-looks-back':
        return `Nobody asked for this run, and it only looks back at completed tasks, so you can’t use ${refusal.tool.value} here. Read, propose a task, or stay quiet.`;
      case 'only-answers':
        return refusal.onlyGivesAView
          ? `You may only say what you think of one request here, so you can’t use ${refusal.tool.value}. Read, propose a task, or use answer-task with --how pass-on to write your view.`
          : `You may only answer this task until a person hands it to you, so you can’t use ${refusal.tool.value} here. Read, propose a task, or use answer-task to answer the task or pass it on.`;
      case 'answers-one-task':
        return refusal.onlyGivesAView
          ? `This conversation is only for your view on one request of task ${refusal.task.value}. Use answer-task with --how pass-on for that task.`
          : `This conversation is only for task ${refusal.task.value}. Here you can only answer that task or pass it on.`;
      case 'asks-something-newer':
        return `Task ${refusal.task.value} no longer asks the question that this conversation is for. It asks a newer one, which you can’t answer here. If a person here wants to answer it, ask them to do so on the task. If you know something that helps, use answer-task with --how pass-on.`;
      case 'acts-for-nobody':
        return refusal.because === 'several-people'
          ? 'Several people wrote to you in this run, so it can’t act for one of them. Mention the person who wants this, say what you will do for them, and ask them to reply here. Do it when they reply.'
          : 'Nobody asked for this run, so it can’t act for a person. Mention the person this is for, say what you will do for them, and ask them to reply here. Do it when they reply.';
      case 'not-asked-there':
        return refusal.read.length === 0
          ? 'Nobody wrote to you in this run, and you change a task only when a person asks you to. Tell people what you recommend instead.'
          : `Give in --message the number of the message that asks for this. It must be one that a person wrote to you in this run: ${refusal.read.map((each) => each.value).join(', ')}.`;
      case 'only-pauses-beside-text-from-outside':
        return `What others wrote, also outside the team, can have reached this conversation. So you can only stop a run or put a task on hold here. To ${ON_THE_TASK[refusal.change]}, a person must open the task in Spotlight and do it there.`;
      case 'push-not-to-a-branch':
      case 'push-deletes-a-branch':
        return BranchPushRefused.text(refusal);
      case 'push-to-default-branch':
        return `${refusal.branch.value} is the default branch. Push the change to a new branch and open a pull request.`;
      case 'push-after-text-from-outside':
        return `This run follows text from outside, so you can’t push to ${refusal.branch.value}. Push only to the branch of a pull request that you opened here, propose a task, or say what you found.`;
      case 'push-while-looking-back':
        return `Nobody asked for this run, and it only looks back at completed tasks, so you can’t push to ${refusal.branch.value}. Propose a task instead.`;
      case 'push-while-answering':
        return `You may only answer this task until a person hands it to you, so you can’t push to ${refusal.branch.value}. Propose a task instead, or pass the question on.`;
      case 'branch-of-another-task':
        return `Branch ${refusal.branch.value} belongs to another task. Push the change to a new branch.`;
      case 'branch-of-another-run':
        return `Another run of yours has branch ${refusal.branch.value} right now. Try again when that run is over${refusal.mayPlan ? ', for example with plan-wake-up' : ''}: fetch the branch, put your change on top of it, then push without --force.`;
      case 'push-replaces-commits-of-another-chat':
        return `The push replaces commits on ${refusal.branch.value} that you pushed from another conversation, or Spotlight could not check it. Fetch the branch, put your change on top of it, and push without --force. If you need newer commits of the base branch, merge it instead of rebasing. Push from the checkout of the repository in the workspace: Spotlight checks a push against that checkout, not against another clone.`;
      case 'base-differs-from-task':
        return `The task of branch ${refusal.branch.value} starts from ${refusal.base ? `branch ${refusal.base.value}` : 'the default branch'}, and its pull request goes there. Open the pull request without a base, or push the change to a new branch.`;
      case 'branch-of-released-task':
        return `The task of branch ${refusal.branch.value} ${refusal.completed ? 'is completed' : 'was handed to the line'}. Push the change to a new branch.`;
      case 'branch-off-the-line':
        return `The task of branch ${refusal.branch.value} is on ${refusal.line.value}, which does not work on ${refusal.repository.value}. Push the change in ${refusal.repository.value} to a branch with another name.`;
    }
  },
};
