package session_test

import (
	"strings"
	"testing"

	"usespotlight.ai/data-plane/protocol"
)

func answered(sessionID string) func(*runOptions) {
	return func(o *runOptions) {
		o.briefing = "## Fix the queue"
		o.resume = protocol.Resume{SessionID: sessionID, ResumeSession: true,
			Asked: &protocol.Ask{Next: "review", Note: "Which word should the test use?"}}
		o.messages = [][]protocol.Message{{{Position: 3, Body: "Use the word tidepool."}}}
	}
}

func TestAnAgentThatLostItsConversationGetsTheQuestionBeforeTheAnswer(t *testing.T) {
	told := agentOutput(t, run(t, harness(t, echoPrompt, "end_turn"), answered("session_forgotten")))

	briefing, question, answer := strings.Index(told, "Fix the queue"), strings.Index(told, "Which word should the test use?"), strings.Index(told, "Use the word tidepool.")
	if briefing < 0 || question < briefing || answer < question {
		t.Errorf("the agent was told %s", told)
	}
}

func TestAnAgentThatKeptItsConversationGetsOnlyTheAnswer(t *testing.T) {
	told := agentOutput(t, run(t, harness(t, echoPrompt, "end_turn"), answered("session_known")))

	if strings.Contains(told, "Which word") || !strings.Contains(told, "Use the word tidepool.") {
		t.Errorf("the agent was told %s", told)
	}
}
