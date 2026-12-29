import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { InvalidChatMessageError } from '@work/domain/exceptions/invalid-chat-message.error';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { TargetStation } from '@work/domain/value-objects/target-station.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { TraceReference } from '@work/domain/value-objects/trace-reference.vo';
import { describe, expect, it } from 'vitest';

const IMPLEMENTATION = TargetStation.rehydrate({
  teamId: TeamId.of('team_1'),
  lineId: LineId.of('line_1'),
  lineKey: LineKey.of('delivery'),
  lineName: LineName.of('Delivery'),
  stationId: StationId.of('station_1'),
  stationKey: StationKey.of('implementation'),
  stationName: StationName.of('Implementation'),
});

const RETRIES = TraceReference.of({
  taskId: TaskId.of('task_1'),
  title: TaskTitle.of('Retries back off'),
  teamId: TeamId.of('team_1'),
});

describe('ChatMessageBody.fromInput', () => {
  it('keeps what the person wrote', () => {
    expect(
      ChatMessageBody.fromInput('  Make it smaller.  ', [], [], IMPLEMENTATION)
        .value,
    ).toBe('Make it smaller.');
  });

  it('says which station the person wants to improve when nothing was written', () => {
    expect(ChatMessageBody.fromInput('', [], [], IMPLEMENTATION).value).toBe(
      'Requested an improvement to Implementation on Delivery.',
    );
  });

  it('names the station before the traces it shares', () => {
    expect(
      ChatMessageBody.fromInput('', [], [RETRIES], IMPLEMENTATION).value,
    ).toBe(
      'Requested an improvement to Implementation on Delivery. Shared the trace of Retries back off.',
    );
  });

  it('rejects a message that says nothing, attaches nothing and names nothing', () => {
    expect(() => ChatMessageBody.fromInput('   ')).toThrow(
      InvalidChatMessageError,
    );
  });

  it.each([0, 1])('cuts no emoji in half, %i in', (before) => {
    const cut = ChatMessageBody.cut('x'.repeat(before) + '🚀'.repeat(20_000));

    expect(cut.value).toMatch(/^x?(?:🚀)+…$/u);
  });

  it('has a notice for the agent under its words', () => {
    const body = ChatMessageBody.of('Why?').withNotice(
      'Also tagged here: Milo.',
    );

    expect(body.words).toBe('Why?');
    expect(body.notice).toBe('Also tagged here: Milo.');
    expect(body.value).toBe('Why?\n\nAlso tagged here: Milo.');
  });

  it('has room for a notice up to its limit', () => {
    const body = ChatMessageBody.of('Why?');

    expect(body.withNotice('n'.repeat(body.room)).value).toHaveLength(
      ChatMessageBody.MAX_LENGTH,
    );
    expect(() => body.withNotice('n'.repeat(body.room + 1))).toThrow(
      InvalidChatMessageError,
    );
  });

  it('refuses a notice that says nothing', () => {
    expect(() => ChatMessageBody.of('Why?').withNotice(' \n')).toThrow(
      InvalidChatMessageError,
    );
  });

  it('is not the same as one whose writer said the notice', () => {
    const told = ChatMessageBody.of('Why?').withNotice('Now?');

    expect(told.equals(ChatMessageBody.of('Why?\n\nNow?'))).toBe(false);
    expect(told.equals(ChatMessageBody.of('Why?').withNotice('Now?'))).toBe(
      true,
    );
  });
});
