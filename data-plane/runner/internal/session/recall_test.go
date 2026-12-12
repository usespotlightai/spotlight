package session

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"testing"
	"time"

	"usespotlight.ai/data-plane/protocol"
)

type spanRead struct {
	SpanID     string `json:"spanId"`
	Name       string `json:"name"`
	Start      string `json:"startTimeUnixNano"`
	End        string `json:"endTimeUnixNano"`
	Attributes []struct {
		Key   string `json:"key"`
		Value struct {
			StringValue string `json:"stringValue"`
			IntValue    string `json:"intValue"`
		} `json:"value"`
	} `json:"attributes"`
	Status *struct {
		Code    int    `json:"code"`
		Message string `json:"message"`
	} `json:"status"`
}

func readSpan(t *testing.T, raw json.RawMessage) (spanRead, map[string]string) {
	t.Helper()

	var span spanRead
	if err := json.Unmarshal(raw, &span); err != nil {
		t.Fatal(err)
	}

	attributes := map[string]string{}
	for _, each := range span.Attributes {
		attributes[each.Key] = each.Value.StringValue + each.Value.IntValue
	}

	return span, attributes
}

func TestARecallIsASpanSayingWhatWasRequestedAndHowManyCameBack(t *testing.T) {
	from := time.Date(2026, 9, 27, 10, 0, 0, 0, time.UTC)

	span, attributes := readSpan(t, recalled(
		protocol.RecallRequest{Words: "upload retries"},
		from, from.Add(40*time.Millisecond),
		json.RawMessage(`[{"key":"upload-retries"},{"key":"delivery/upload-retries"}]`), nil,
	))

	if span.Name != "spotlight.recall" || len(span.SpanID) != 16 || span.Status != nil {
		t.Fatalf("span %+v", span)
	}
	if span.Start != "1790503200000000000" || span.End != "1790503200040000000" {
		t.Errorf("timed %s to %s", span.Start, span.End)
	}
	if attributes["spotlight.recall.words"] != "upload retries" || attributes["spotlight.recall.found"] != "2" {
		t.Errorf("attributes %v", attributes)
	}
}

func TestARecallByKeyThatFailedSaysSo(t *testing.T) {
	now := time.Now()

	span, attributes := readSpan(t, recalled(
		protocol.RecallRequest{Key: "delivery/upload-retries"}, now, now, nil, errors.New("no such memory"),
	))

	if attributes["spotlight.recall.key"] != "delivery/upload-retries" || span.Status == nil || span.Status.Code != 2 {
		t.Errorf("span %+v, attributes %v", span, attributes)
	}
	if _, counted := attributes["spotlight.recall.found"]; counted {
		t.Error("a failed recall found nothing to count")
	}
}

func TestOneWordThatIsAStandingKeyReadsThatMemory(t *testing.T) {
	files := []protocol.MemoryFile{
		{Path: ".spotlight/memory/upload-retries.md", Key: "upload-retries"},
		{Path: ".spotlight/memory/delivery/flaky-tests.md", Key: "delivery/flaky-tests"},
	}

	for request, want := range map[protocol.RecallRequest]protocol.RecallRequest{
		{Words: "upload-retries"}:     {Key: "upload-retries"},
		{Words: " upload-retries "}:   {Key: "upload-retries"},
		{Words: "retries"}:            {Words: "retries"},
		{Words: "upload retries"}:     {Words: "upload retries"},
		{Words: "flaky-tests"}:        {Words: "flaky-tests"},
		{Key: "delivery/flaky-tests"}: {Key: "delivery/flaky-tests"},
		{Key: "delivery/gone"}:        {Key: "delivery/gone"},
	} {
		if got := standingKey(request, files); got != want {
			t.Errorf("%+v became %+v, want %+v", request, got, want)
		}
	}
}

type answeredWith int

func (a answeredWith) Error() string   { return http.StatusText(int(a)) }
func (a answeredWith) StatusCode() int { return int(a) }

type recallingJournal struct {
	Journal
	read     error
	searched []string
	keys     []string
}

func (r *recallingJournal) RecallMemory(_ context.Context, _, key string) (json.RawMessage, error) {
	r.keys = append(r.keys, key)
	if r.read != nil {
		return nil, r.read
	}
	return json.RawMessage(`{"key":"` + key + `"}`), nil
}

func (r *recallingJournal) RecallMemories(_ context.Context, _, words string) (json.RawMessage, error) {
	r.searched = append(r.searched, words)
	return json.RawMessage(`[]`), nil
}

func TestAKeyNoMemoryHasIsSearchedAsWords(t *testing.T) {
	for _, status := range []int{http.StatusNotFound, http.StatusUnprocessableEntity} {
		journal := &recallingJournal{read: fmt.Errorf("recall src/uploads: %w", answeredWith(status))}

		answer, made, err := recall(t.Context(), journal, "run_1", protocol.RecallRequest{Key: "src/uploads"})

		if err != nil || string(answer) != `[]` || made != (protocol.RecallRequest{Words: "src/uploads"}) {
			t.Errorf("%d: answered %s as %+v, %v", status, answer, made, err)
		}
		if !slices.Equal(journal.keys, []string{"src/uploads"}) || !slices.Equal(journal.searched, []string{"src/uploads"}) {
			t.Errorf("%d: read %v, searched %v", status, journal.keys, journal.searched)
		}
	}
}

func TestAKeyThatStandsIsReadAndNotSearched(t *testing.T) {
	journal := &recallingJournal{}

	answer, made, err := recall(t.Context(), journal, "run_1", protocol.RecallRequest{Key: "delivery/upload-retries"})

	if err != nil || string(answer) != `{"key":"delivery/upload-retries"}` || made.Key != "delivery/upload-retries" || len(journal.searched) != 0 {
		t.Errorf("answered %s as %+v, %v, searched %v", answer, made, err, journal.searched)
	}
}

func TestAReadThatFailsOtherwiseIsNotSearched(t *testing.T) {
	for _, failure := range []error{answeredWith(http.StatusConflict), errors.New("connection refused")} {
		journal := &recallingJournal{read: failure}

		_, _, err := recall(t.Context(), journal, "run_1", protocol.RecallRequest{Key: "delivery/upload-retries"})

		if !errors.Is(err, failure) || len(journal.searched) != 0 {
			t.Errorf("%v: got %v, searched %v", failure, err, journal.searched)
		}
	}
}
