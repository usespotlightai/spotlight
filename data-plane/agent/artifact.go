package agent

import (
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"mime"
	"net/http"
	"os"
	"strings"

	"usespotlight.ai/data-plane/flagset"
	"usespotlight.ai/data-plane/protocol"
)

func artifactCmd(args []string, out io.Writer) error {
	if len(args) == 0 || args[0] != "publish" {
		return fmt.Errorf("say what to do with the artifact\n%s", artifactPublishHelp.Synopsis())
	}

	flags := flag.NewFlagSet("artifact publish", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	title := flags.String("title", "", "the name people see")

	named, err := flagset.Interspersed(flags, args[1:])
	if err != nil {
		return fmt.Errorf("%v\n%s", err, artifactPublishHelp.Synopsis())
	}
	if len(named) != 1 {
		return fmt.Errorf("name one file to publish\n%s", artifactPublishHelp.Synopsis())
	}

	file, err := fileToPublish(named[0])
	if err != nil {
		return err
	}

	endpoint, token := os.Getenv(protocol.AgentAPIURLVar), os.Getenv(protocol.AgentAPITokenVar)
	if endpoint == "" || token == "" {
		return fmt.Errorf("no run to publish from: spotlight runs inside a Spotlight workspace")
	}

	body, err := json.Marshal(protocol.HandedArtifact{Title: strings.TrimSpace(*title), File: file})
	if err != nil {
		return err
	}

	uploading := &http.Client{Timeout: answerWithin + attachEachWithin}
	answered, err := postWith(uploading, strings.TrimSuffix(endpoint, "/")+protocol.AgentAPIArtifactsPath, token, body)
	if err != nil {
		return err
	}

	var published protocol.PublishedArtifact
	if err := json.Unmarshal([]byte(answered), &published); err != nil {
		return fmt.Errorf("Spotlight answered with %q", answered)
	}

	opens := "Only the person in this chat can open it, until they share it with the team."
	if published.SharedWithTeam {
		opens = "The team can open it."
	}
	fmt.Fprintf(out, "Published %s, version %d. %s\n", published.Title, published.Version, opens)

	return nil
}

func fileToPublish(path string) (protocol.HandedFile, error) {
	files, err := handedFiles([]string{path})
	if err != nil {
		return protocol.HandedFile{}, fmt.Errorf("publish: %w", err)
	}

	file := files[0]
	if bare, _, err := mime.ParseMediaType(file.ContentType); err == nil {
		file.ContentType = bare
	}

	return file, nil
}
