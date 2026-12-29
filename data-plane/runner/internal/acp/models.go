package acp

import (
	"regexp"
	"slices"
	"strings"
)

var modelID = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._:@/-]*$`)

// Models are the models each session used so far. A cost is the total of its session, so it covers all of them.
type Models map[string][]string

// Used adds the models a harness named, and says whether one is new to the session. A harness also names things that are
// not models, such as "<synthetic>", and can add the context window, as in "claude-opus-5-5[1m]".
func (m Models) Used(session string, named ...string) bool {
	added := false
	for _, each := range named {
		id, _, _ := strings.Cut(each, "[")
		if !modelID.MatchString(id) || slices.Contains(m[session], id) {
			continue
		}
		m[session] = append(m[session], id)
		added = true
	}
	return added
}

func (m Models) Of(session string) []string {
	return slices.Clone(m[session])
}
