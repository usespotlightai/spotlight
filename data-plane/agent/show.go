package agent

import (
	"encoding/json"
	"fmt"
	"io"
	"strconv"
	"strings"

	"usespotlight.ai/data-plane/protocol"
)

func showCmd(args []string, out io.Writer) error {
	if len(args) < 1 || len(args) > 2 {
		return fmt.Errorf("name the port of the server\n%s", showHelp.Synopsis())
	}

	port, err := strconv.Atoi(args[0])
	if err != nil || port < 1 || port > protocol.MaxPort {
		return fmt.Errorf("%q is not a port between 1 and 65535\n%s", args[0], showHelp.Synopsis())
	}

	label := ""
	if len(args) == 2 {
		label = strings.TrimSpace(args[1])
	}

	answered, err := memoryCall(protocol.AgentAPIShowPath, protocol.ShowRequest{Port: port, Label: label}, "show a server")
	if err != nil {
		return err
	}

	var shown protocol.KeptServer
	if err := json.Unmarshal([]byte(answered), &shown); err != nil {
		return fmt.Errorf("Spotlight answered with %q", answered)
	}

	name := shown.Label
	if name == "" {
		name = strings.Join(shown.Command, " ")
	}
	fmt.Fprintf(out, "Shown on the task: %s on port %d. A person can open it from there.\n", name, shown.Port)
	fmt.Fprintln(out, "Leave it running. It stays up after your turn, and a person can start it again from the task when it stops.")

	return nil
}
