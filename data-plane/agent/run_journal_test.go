package agent

import (
	"strings"
	"testing"

	"usespotlight.ai/data-plane/protocol"
)

func journalOfRunSpending(spend *protocol.TraceSpend) string {
	return journalMarkdown(protocol.HistoryRun{
		RunID: "run_1",
		Trace: protocol.Trace{Roots: []protocol.TraceNode{{
			ID: "run:run_1", Kind: "run", Name: "Run", Category: "agent", Spend: spend,
		}}},
	})
}

func TestJournalShowsTheCostOfARun(t *testing.T) {
	amount, currency := 0.42, "USD"

	got := journalOfRunSpending(&protocol.TraceSpend{Known: true, TotalCost: &amount, Currency: &currency})

	if !strings.Contains(got, "cost: 0.42 USD") {
		t.Errorf("journal %q has no cost", got)
	}
}

func TestJournalSaysTheCostIsUnknownWhenSpotlightCouldNotReadIt(t *testing.T) {
	got := journalOfRunSpending(&protocol.TraceSpend{Known: false})

	if !strings.Contains(got, "cost: unknown") {
		t.Errorf("journal %q does not say the cost is unknown", got)
	}
}

func TestJournalLeavesOutTheCostOfARunThatCostNothingKnown(t *testing.T) {
	got := journalOfRunSpending(&protocol.TraceSpend{Known: true})

	if strings.Contains(got, "cost:") {
		t.Errorf("journal %q shows a cost", got)
	}
}
