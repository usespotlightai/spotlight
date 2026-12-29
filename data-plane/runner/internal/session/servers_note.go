package session

import (
	"cmp"
	"context"
	"fmt"
	"strings"

	"usespotlight.ai/data-plane/protocol"
)

func keptFor(ctx context.Context, run protocol.Run, servers ServerShower) []KeptServer {
	if servers == nil || replays(run) || searches(run) || assists(run) {
		return nil
	}
	return servers.Kept(ctx)
}

func serversNote(servers []KeptServer) string {
	var running, stopped []string
	for _, each := range servers {
		command := "command not kept, for example because it was too long,"
		if len(each.Command) > 0 {
			command = "`" + strings.Join(each.Command, " ") + "`"
		}
		described := fmt.Sprintf("%s on port %d (%s in %s)",
			cmp.Or(each.Label, "a server"), each.Port, command, each.Cwd)
		if each.Listening {
			running = append(running, described)
		} else {
			stopped = append(stopped, described)
		}
	}

	note := ""
	if len(running) > 0 {
		note += "These servers from earlier turns still run in your sandbox: " + strings.Join(running, "; ") + ". " +
			"A person can open them from the task. Leave them running, and restart one only when a change needs it.\n\n"
	}
	if len(stopped) > 0 {
		note += "These servers from earlier turns stopped: " + strings.Join(stopped, "; ") + ". " +
			"Start one again if the person needs it.\n\n"
	}
	return note
}
