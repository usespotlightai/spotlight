package session

import (
	"errors"
	"fmt"
	"testing"
)

type refusedArchive struct{ message string }

func (r refusedArchive) Error() string {
	return "POST /api/runs/run_1/working-copy-archive: 422 Unprocessable Entity: {\"message\":\"" + r.message + "\"}"
}

func (r refusedArchive) ClientErrorMessage() (string, bool) { return r.message, r.message != "" }

func TestSaysInOneSentenceWhyTheControlPlaneRefusedAnArchive(t *testing.T) {
	const why = "Working copy archive descends from base base-v1, which is not a base of store pando-qa."
	refused := fmt.Errorf("request an archive: %w", refusedArchive{message: why})

	if got := refusalOf(refused); got != why {
		t.Errorf("said %q about a refused archive, wanted the control plane's sentence", got)
	}
	if got := refusalOf(errors.New("the store is not reachable")); got != "the store is not reachable" {
		t.Errorf("said %q about an archive that failed on the way", got)
	}
}
