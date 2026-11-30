package session

import (
	"errors"
	"fmt"
	"strings"

	"usespotlight.ai/data-plane/runner/internal/prepare"
)

const unreadyOutputLines = 20

type setupFailure struct {
	path    string
	command string
	err     error
	output  string
}

func unreadyNote(failures []setupFailure) string {
	if len(failures) == 0 {
		return ""
	}

	var note strings.Builder
	note.WriteString("Setup failed before your turn, so these repositories may not be ready to build or test:\n")
	lacking := false
	for _, failure := range failures {
		if missing := (*prepare.MissingToolError)(nil); errors.As(failure.err, &missing) {
			lacking = true
			fmt.Fprintf(&note, "\n- %s: `%s` did not run: %v\n", failure.path, failure.command, missing)
			continue
		}
		fmt.Fprintf(&note, "\n- %s: `%s` failed: %v\n", failure.path, failure.command, failure.err)
		if last := lastLines(failure.output, unreadyOutputLines); last != "" {
			fence := fenceFor(last)
			fmt.Fprintf(&note, "  Last output:\n  %s\n%s\n  %s\n", fence, indented(last, "  "), fence)
		}
	}
	note.WriteString("\nDo the task as far as you can. In your handover, say that setup failed, for which repositories, and the cause the output shows, so that a person can repair the setup.\n")
	if lacking {
		note.WriteString("Where the sandbox lacks a tool, don't work around it by downloading one: quote what the note above says to change, so the person can fix the line's image or setup.\n")
	}
	note.WriteString("\n")
	return note.String()
}

func lastLines(output string, count int) string {
	lines := strings.Split(strings.TrimSpace(output), "\n")
	if len(lines) > count {
		lines = lines[len(lines)-count:]
	}
	return strings.TrimSpace(strings.Join(lines, "\n"))
}

func fenceFor(text string) string {
	longest, run := 0, 0
	for _, char := range text {
		if char == '`' {
			run++
			longest = max(longest, run)
			continue
		}
		run = 0
	}
	return strings.Repeat("`", max(3, longest+1))
}

func indented(text, by string) string {
	return by + strings.ReplaceAll(text, "\n", "\n"+by)
}
