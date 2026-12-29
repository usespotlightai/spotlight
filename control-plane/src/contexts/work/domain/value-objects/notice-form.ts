import { InvalidNoticeError } from '@work/domain/exceptions/invalid-notice.error';

// Asked: an agent waits for an answer in its chat. Name-agent: a team has no agent yet.
export const NOTICE_FORMS = [
  'ended',
  'advice',
  'pattern',
  'asked',
  'name-agent',
] as const;

export type NoticeForm = (typeof NOTICE_FORMS)[number];

export const noticeForm = (raw: string): NoticeForm => {
  const form = NOTICE_FORMS.find((each) => each === raw);

  if (!form) {
    throw new InvalidNoticeError(
      `form must be one of ${NOTICE_FORMS.join(', ')}, not ${raw}`,
    );
  }

  return form;
};
