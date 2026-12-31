package protocol

import (
	"regexp"
	"strings"
)

type RecallRequest struct {
	Words string `json:"words,omitempty"`
	Key   string `json:"key,omitempty"`
}

type RememberRequest struct {
	Body  string   `json:"body"`
	Scope string   `json:"scope,omitempty"`
	Paths []string `json:"paths,omitempty"`
	Cwd   string   `json:"cwd,omitempty"`
	// The person's answer on a task that the memory rests on.
	Answer string `json:"answer,omitempty"`
	// The memory that it takes the place of.
	Replaces string `json:"replaces,omitempty"`
	// Memories about something alike that stay true.
	Beside []string `json:"beside,omitempty"`
}

type Memory struct {
	RevisionID string   `json:"revisionId"`
	SetID      string   `json:"setId"`
	Key        string   `json:"key"`
	Body       string   `json:"body"`
	Content    string   `json:"content"`
	Scope      string   `json:"scope"`
	Repository *string  `json:"repository"`
	Paths      []string `json:"paths"`
	StoodFrom  string   `json:"stoodFrom"`
	StoodUntil *string  `json:"stoodUntil"`
	Runs       int      `json:"runs"`
}

type Forgetting struct {
	Key    string `json:"key"`
	Reason string `json:"reason"`
}

type MemoryFolder struct {
	Repository string `json:"repository"`
	Path       string `json:"path"`
}

type MemoryDraft struct {
	Key      string        `json:"key"`
	Folder   *MemoryFolder `json:"folder"`
	File     *string       `json:"file"`
	Writable bool          `json:"writable"`
}

type MemoryPullRequest struct {
	URL   string `json:"url"`
	State string `json:"state"`
}

type ProposedMemory struct {
	ID          string             `json:"id"`
	Body        string             `json:"body"`
	State       string             `json:"state"`
	Scope       string             `json:"scope"`
	Repository  *string            `json:"repository"`
	Paths       []string           `json:"paths"`
	Forgets     *Forgetting        `json:"forgets"`
	Draft       MemoryDraft        `json:"draft"`
	PullRequest *MemoryPullRequest `json:"pullRequest"`
}

type MemoryFileRepository struct {
	Owner string `json:"owner"`
	Name  string `json:"name"`
}

type MemoryFile struct {
	Path       string                `json:"path"`
	Body       string                `json:"body"`
	Key        string                `json:"key"`
	Repository *MemoryFileRepository `json:"repository"`
	Paths      []string              `json:"paths"`
	Briefed    bool                  `json:"briefed"`
	Elsewhere  bool                  `json:"elsewhere"`
}

type ForgetRequest struct {
	Key     string `json:"key"`
	Because string `json:"because"`
	Answer  string `json:"answer,omitempty"`
}

type TouchedRequest struct {
	Paths []string `json:"paths"`
}

type TouchedAnswer struct {
	Context string `json:"context"`
}

type DeliveredMemories struct {
	Keys []string `json:"keys"`
}

var memoryName = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,99}$`)

func IsMemoryKey(key string) bool {
	parts := strings.Split(key, "/")
	if len(parts) > 3 {
		return false
	}
	for _, part := range parts {
		if !memoryName.MatchString(part) {
			return false
		}
	}

	return true
}
