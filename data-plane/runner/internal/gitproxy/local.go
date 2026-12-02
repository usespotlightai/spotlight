package gitproxy

import (
	"compress/gzip"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"strings"
	"sync"
)

const uploadPack = "git-upload-pack"

// ServeLocally answers fetches and pushes of the checkout at path from the bare repository at bare, never from
// the control plane. A push there is accepted and kept in bare alone.
func (s *Serving) ServeLocally(path, bare string) {
	if s != nil {
		s.local.Store(strings.Trim(path, "/"), bare)
	}
}

type localRepositories = sync.Map

func localRequest(local *localRepositories, r *http.Request, prefix string) (bare, service string, advertises, ok bool) {
	relative := strings.TrimPrefix(r.URL.Path, prefix)

	switch {
	case strings.HasSuffix(relative, "/info/refs"):
		relative = strings.TrimSuffix(relative, "/info/refs")
		service, advertises = r.URL.Query().Get("service"), true
	case strings.HasSuffix(relative, "/"+uploadPack):
		relative, service = strings.TrimSuffix(relative, "/"+uploadPack), uploadPack
	case strings.HasSuffix(relative, "/"+receivePack):
		relative, service = strings.TrimSuffix(relative, "/"+receivePack), receivePack
	default:
		return "", "", false, false
	}

	found, ok := local.Load(strings.TrimSuffix(relative, ".git"))
	if !ok {
		return "", "", false, false
	}
	return found.(string), service, advertises, true
}

func serveLocally(w http.ResponseWriter, r *http.Request, bare, service string, advertises bool) {
	if service != uploadPack && service != receivePack {
		http.Error(w, "this remote answers only git's smart HTTP protocol", http.StatusForbidden)
		return
	}
	if advertises != (r.Method == http.MethodGet) {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}

	args := []string{strings.TrimPrefix(service, "git-"), "--stateless-rpc"}
	if advertises {
		args = append(args, "--advertise-refs")
	}
	command := exec.CommandContext(r.Context(), "git", append(args, bare)...)
	// Protocol v0 keeps the advertisement to the one form below.
	command.Env = append(os.Environ(), "GIT_PROTOCOL=", "GIT_TERMINAL_PROMPT=0")
	command.Stderr = io.Discard

	if advertises {
		w.Header().Set("Content-Type", "application/x-"+service+"-advertisement")
	} else {
		body := io.Reader(r.Body)
		if r.Header.Get("Content-Encoding") == "gzip" {
			unzipped, err := gzip.NewReader(r.Body)
			if err != nil {
				http.Error(w, "the request body is not gzip", http.StatusBadRequest)
				return
			}
			defer func() { _ = unzipped.Close() }()
			body = unzipped
		}
		command.Stdin = body
		w.Header().Set("Content-Type", "application/x-"+service+"-result")
	}
	w.Header().Set("Cache-Control", "no-cache")

	out, err := command.StdoutPipe()
	if err != nil {
		http.Error(w, "cannot start git", http.StatusInternalServerError)
		return
	}
	if err := command.Start(); err != nil {
		http.Error(w, "cannot start git", http.StatusInternalServerError)
		return
	}

	w.WriteHeader(http.StatusOK)
	if advertises {
		announced := fmt.Sprintf("# service=%s\n", service)
		_, _ = fmt.Fprintf(w, "%04x%s0000", len(announced)+4, announced)
	}
	_, _ = io.Copy(flushing{w}, out)
	_ = command.Wait()
}
