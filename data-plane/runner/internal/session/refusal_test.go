package session

import (
	"errors"
	"fmt"
	"net/http"
	"testing"

	"usespotlight.ai/data-plane/control"
)

func TestSaysInOneSentenceWhyTheControlPlaneRefusedAnArchive(t *testing.T) {
	const why = "Working copy archive has no base, but store pando-qa has one."
	refused := fmt.Errorf("request a sandbox archive: %w", &control.ResponseError{
		Status:  http.StatusUnprocessableEntity,
		Message: why,
		Err:     errors.New(`POST /api/sandboxes/sandbox_1/working-copy-archive: 422 Unprocessable Entity: {"message":"` + why + `"}`),
	})

	if got := refusalOf(refused); got != why {
		t.Errorf("said %q about a refused archive, wanted the control plane's sentence", got)
	}
}

func TestSaysWhatFailedWhenTheArchiveFailedOnTheWay(t *testing.T) {
	failed := fmt.Errorf("request a sandbox archive: %w", &control.ResponseError{
		Status: http.StatusBadGateway,
		Err:    errors.New("POST /api/sandboxes/sandbox_1/working-copy-archive: 502 Bad Gateway"),
	})

	if got := refusalOf(failed); got != failed.Error() {
		t.Errorf("said %q about an archive that failed on the way", got)
	}
	if got := refusalOf(errors.New("the store is not reachable")); got != "the store is not reachable" {
		t.Errorf("said %q about an archive that failed in the store", got)
	}
}
