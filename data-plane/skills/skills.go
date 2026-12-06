// Package skills writes the skills that Spotlight serves for a person's own agents into a repository.
package skills

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"time"

	"usespotlight.ai/data-plane/credentials"
	"usespotlight.ai/data-plane/flagset"
)

const (
	urlVar         = credentials.URLVar
	defaultAddress = credentials.DefaultAddress
	clientHeader   = "Spotlight-Client"
)

var skillName = regexp.MustCompile(`^[a-z][a-z0-9-]{0,63}$`)

var skillFolders = []string{".claude/skills", ".agents/skills"}

type file struct {
	Path string `json:"path"`
	Text string `json:"text"`
}

type cli struct {
	env     func(string) string
	out     io.Writer
	version string
	http    *http.Client
	root    func() (string, error)
	rename  func(from, to string) error
}

func Main(args []string, version string) int {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	c := &cli{env: os.Getenv, out: os.Stdout, version: version, http: &http.Client{Timeout: 30 * time.Second}, root: repositoryRoot, rename: os.Rename}

	if err := c.run(ctx, args); err != nil {
		fmt.Fprintln(os.Stderr, "spotlight skills:", err)
		return 1
	}

	return 0
}

func (c *cli) run(ctx context.Context, args []string) error {
	if len(args) == 0 {
		return errors.New(skillsHelp.Synopsis())
	}

	switch args[0] {
	case "add":
		return c.add(ctx, args[1:])
	default:
		return fmt.Errorf("no command %q\n%s", "skills "+args[0], skillsHelp.Synopsis())
	}
}

func (c *cli) add(ctx context.Context, args []string) error {
	set := flag.NewFlagSet(addHelp.Path, flag.ContinueOnError)
	set.SetOutput(io.Discard)
	given := set.String("url", "", "")

	positional, err := flagset.Interspersed(set, args)
	if err != nil || len(positional) != 1 {
		return errors.New(addHelp.Synopsis())
	}
	name := positional[0]
	if !skillName.MatchString(name) {
		return fmt.Errorf("%q is not a skill name. Use lowercase letters, digits and dashes", name)
	}

	address, err := credentials.Choose(c.env, *given)
	if err != nil {
		return err
	}

	files, err := c.fetch(ctx, address, name)
	if err != nil {
		return err
	}

	root, err := c.root()
	if err != nil {
		return err
	}

	folder := "spotlight-" + name
	if err := c.install(root, folder, files); err != nil {
		return err
	}

	_, err = fmt.Fprintf(c.out, "Added the %s skill to %s.\nAsk your agent: /%s\n", name, strings.Join(skillFolders, " and "), folder)
	return err
}

func (c *cli) fetch(ctx context.Context, address, name string) ([]file, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, address+"/api/local-skills/"+url.PathEscape(name), nil)
	if err != nil {
		return nil, err
	}
	request.Header.Set(clientHeader, "cli/"+c.version)

	response, err := c.http.Do(request)
	if err != nil {
		return nil, fmt.Errorf("could not reach %s: %w", address, err)
	}
	defer response.Body.Close()

	switch response.StatusCode {
	case http.StatusOK:
	case http.StatusNotFound:
		return nil, fmt.Errorf("%s has no skill named %s", address, name)
	default:
		return nil, fmt.Errorf("%s answered %s", address, response.Status)
	}

	var body struct {
		Files []file `json:"files"`
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 1<<20)).Decode(&body); err != nil {
		return nil, fmt.Errorf("could not read the skill from %s: %w", address, err)
	}
	if len(body.Files) == 0 {
		return nil, fmt.Errorf("%s sent the %s skill without files", address, name)
	}
	for _, each := range body.Files {
		if !inside(each.Path) {
			return nil, fmt.Errorf("%s sent a file outside the skill's folder: %q", address, each.Path)
		}
	}

	return body.Files, nil
}

func inside(path string) bool {
	if path == "" || filepath.IsAbs(path) || strings.Contains(path, `\`) {
		return false
	}
	clean := filepath.Clean(filepath.FromSlash(path))

	return clean != "." && clean != ".." && !strings.HasPrefix(clean, ".."+string(filepath.Separator))
}

func (c *cli) install(root, folder string, files []file) error {
	staged := make([]string, 0, len(skillFolders))
	defer func() {
		for _, each := range staged {
			os.RemoveAll(each)
		}
	}()

	for _, each := range skillFolders {
		parent := filepath.Join(root, each)
		if err := os.MkdirAll(parent, 0o755); err != nil {
			return err
		}
		temporary, err := os.MkdirTemp(parent, "."+folder+"-")
		if err != nil {
			return err
		}
		staged = append(staged, temporary)
		if err := os.Chmod(temporary, 0o755); err != nil {
			return err
		}
		if err := write(temporary, files); err != nil {
			return err
		}
	}

	type swap struct{ target, previous string }
	done := make([]swap, 0, len(skillFolders))
	undo := func() {
		for at := len(done) - 1; at >= 0; at-- {
			os.RemoveAll(done[at].target)
			if done[at].previous != "" {
				c.rename(done[at].previous, done[at].target)
			}
		}
	}

	for at, each := range skillFolders {
		target := filepath.Join(root, each, folder)
		previous := staged[at] + "-previous"
		if err := c.rename(target, previous); errors.Is(err, fs.ErrNotExist) {
			previous = ""
		} else if err != nil {
			undo()
			return err
		}
		if err := c.rename(staged[at], target); err != nil {
			if previous != "" {
				c.rename(previous, target)
			}
			undo()
			return err
		}
		done = append(done, swap{target: target, previous: previous})
	}

	for _, each := range done {
		if each.previous != "" {
			os.RemoveAll(each.previous)
		}
	}

	return nil
}

func write(folder string, files []file) error {
	for _, each := range files {
		path := filepath.Join(folder, filepath.FromSlash(each.Path))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			return err
		}
		if err := os.WriteFile(path, []byte(each.Text), 0o644); err != nil {
			return err
		}
	}

	return nil
}

func repositoryRoot() (string, error) {
	top, err := exec.Command("git", "rev-parse", "--show-toplevel").Output()
	if err == nil {
		return strings.TrimSpace(string(top)), nil
	}

	return os.Getwd()
}
