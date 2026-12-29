package stackcheck

import (
	"fmt"
	"strings"

	"usespotlight.ai/data-plane/protocol"
)

// stepHunks holds the hunks a check has added up to its current step.
type stepHunks map[string]bool

func (h stepHunks) advance(step protocol.CheckStep) {
	if step.StartsOver {
		clear(h)
	}
	for _, hunk := range step.Hunks {
		h[hunk] = true
	}
}

// patchOf is the patch that puts the chosen hunks on the base.
func patchOf(files []protocol.ChangedFile, chosen stepHunks) string {
	var patch strings.Builder

	for _, file := range files {
		opened, grown := false, 0

		for _, hunk := range file.Hunks {
			if !chosen[hunk.ID] {
				continue
			}
			if !opened {
				patch.WriteString(file.Header)
				opened = true
			}
			if hunk.Lines == "" {
				continue
			}
			fmt.Fprintf(&patch, "@@ -%d,%d +%d,%d @@\n%s\n",
				hunk.OldStart, hunk.OldLines, newStart(hunk, grown), hunk.NewLines, hunk.Lines)
			grown += hunk.NewLines - hunk.OldLines
		}
	}

	return patch.String()
}

// newStart is the line a hunk starts on once the chosen hunks before it are in place. Git looks there first, so with
// the line it has in the whole change, a hunk could land in a later block that reads the same.
func newStart(hunk protocol.ChangedHunk, grown int) int {
	before := hunk.OldStart
	if hunk.OldLines > 0 {
		before--
	}
	if hunk.NewLines > 0 {
		before++
	}
	return before + grown
}
