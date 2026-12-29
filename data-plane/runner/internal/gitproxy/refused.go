package gitproxy

import (
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
)

// refusePush answers a push the way a git server does that takes none of its refs, so git shows the reason for each.
func refusePush(w http.ResponseWriter, rest io.Reader, push commands, reason string) {
	// Git sends its whole pack before it reads the answer.
	_, _ = io.Copy(io.Discard, rest)

	if !slices.Contains(push.capabilities, "report-status") && !slices.Contains(push.capabilities, "report-status-v2") {
		http.Error(w, reason, http.StatusForbidden)
		return
	}

	var report strings.Builder
	report.WriteString(packet("unpack ok\n"))
	for _, each := range push.updates {
		report.WriteString(packet(fmt.Sprintf("ng %s %s\n", each.ref, reason)))
	}
	report.WriteString("0000")

	w.Header().Set("Content-Type", "application/x-git-receive-pack-result")
	w.Header().Set("Cache-Control", "no-cache")

	most := 0
	switch {
	case slices.Contains(push.capabilities, "side-band-64k"):
		most = 65515
	case slices.Contains(push.capabilities, "side-band"):
		most = 995
	default:
		_, _ = io.WriteString(w, report.String())
		return
	}
	for part := range slices.Chunk([]byte(report.String()), most) {
		_, _ = io.WriteString(w, packet("\x01"+string(part)))
	}
	_, _ = io.WriteString(w, "0000")
}

func packet(line string) string {
	return fmt.Sprintf("%04x%s", len(line)+4, line)
}
