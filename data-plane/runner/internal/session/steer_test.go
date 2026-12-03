package session

import (
	"context"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"usespotlight.ai/data-plane/protocol"
)

type cancels struct {
	Harness
	count atomic.Int32
}

func (c *cancels) Cancel() error {
	c.count.Add(1)
	return nil
}

type lateMessages struct {
	Journal
	asked   chan struct{}
	answer  chan struct{}
	askOnce sync.Once
}

func (m *lateMessages) Messages(context.Context, string) ([]protocol.Message, error) {
	m.askOnce.Do(func() { close(m.asked) })
	<-m.answer
	return []protocol.Message{{Position: 1, Body: "do this instead"}}, nil
}

func TestAMessageThatArrivesAfterItsTurnDoesNotCancelTheNext(t *testing.T) {
	harness := &cancels{}
	messages := &lateMessages{asked: make(chan struct{}), answer: make(chan struct{})}
	talk := &conversation{run: protocol.Run{ID: "run_1"}, harness: harness, control: messages, heartbeat: time.Millisecond, log: quiet}

	steering := talk.steer(context.Background())
	<-messages.asked

	ended := make(chan struct{})
	go func() {
		steering.end()
		close(ended)
	}()
	time.Sleep(10 * time.Millisecond)
	close(messages.answer)
	<-ended

	if got := harness.count.Load(); got != 0 {
		t.Errorf("a turn that had ended was cancelled %d times", got)
	}
}

func TestAMessageMidTurnCancelsThatTurn(t *testing.T) {
	harness := &cancels{}
	messages := &lateMessages{asked: make(chan struct{}), answer: make(chan struct{})}
	close(messages.answer)
	talk := &conversation{run: protocol.Run{ID: "run_1"}, harness: harness, control: messages, heartbeat: time.Millisecond, log: quiet}

	steering := talk.steer(context.Background())
	for harness.count.Load() == 0 {
		time.Sleep(time.Millisecond)
	}
	steering.end()

	if got := harness.count.Load(); got != 1 {
		t.Errorf("the turn was cancelled %d times", got)
	}
}
