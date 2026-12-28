package gitproxy

import (
	"testing"
	"time"

	"usespotlight.ai/data-plane/runner/internal/account"
)

// Listing files holds memory as a check does, so it waits for its turn, and a list that got none counts as not read.
func TestAListOfFilesWaitsForItsTurn(t *testing.T) {
	checking := newOneAtATime()
	over, inTime := checking.turn(t.Context())
	if !inTime {
		t.Fatal("got no turn, though nothing else was read")
	}
	push := pushedRef{Ref: "refs/heads/task", From: "aa", To: "bb"}
	listed := make(chan []pushFiles, 1)
	go func() {
		listed <- pushTeller{checking: checking, limits: changeLimits}.listed(
			t.Context(), checkout{dir: t.TempDir(), as: account.OwnerOf(nil)}, []pushedRef{push}, []wantedList{{Ref: push.Ref, Base: "cc"}})
	}()
	select {
	case <-listed:
		t.Error("listed files while a push was checked")
	case <-time.After(200 * time.Millisecond):
	}
	over()

	got := <-listed
	if len(got) != 1 || got[0].Complete || got[0].Files == nil {
		t.Errorf("told %+v, want a list that could not be read", got)
	}
	over, inTime = checking.turn(t.Context())
	if !inTime {
		t.Error("the list kept its turn")
	}
	over()
}
